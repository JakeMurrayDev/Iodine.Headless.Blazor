using System.Runtime.CompilerServices;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// ADR 04 Amendments 2026-10-27 (decision 3: the token form of attach and the per-popup session; the verdict Prevent at
// escape; chosen by the user 2026-10-27); design point 8 of M4 track 3 (Floating/, settled by the orchestrator
// 2026-10-27; the CompositeRootBehavior precedent). A popup root renders no element: it joins its popup store's session
// token (or draws one), never renders it, cascades it to its parts, and attaches the session handle by token. The Escape chain (FLT-KEY-01,
// FLT-EVT-05; ADR 01 relaxation row "EVD-EVT-11, EVD-DIS-01, FLT-KEY-01"): on WebAssembly the module asks `escape` inside
// the keydown and the decider runs the store's request synchronously, mapping IsCanceled and IsPropagationAllowed to
// the four verdicts; on Server the module applies the fallback to the innermost popup and reports the close.
/// <summary>
/// The session of one popup: the token its parts join, the root's handle on the <c>interactions</c> module, the
/// dismissal configuration and the routing of the module's requests into the popup's store.
/// </summary>
/// <remarks>
/// Every request the session routes is answered with an update that moves <see cref="InteractionsSessionOptions.Answered"/>,
/// sent once the store's sequence ran, so a root sets <see cref="Open"/> and <see cref="ActiveTriggerId"/> in its commit
/// path, before its render; the request's own invocation then answers with the store's result.
/// </remarks>
internal sealed class InteractionsSessionBehavior : IAsyncDisposable
{
    // ADR 04 Amendments 2026-11-11: a trigger answers its presses through its session's counter, and reaches the session by
    // the token it joins. Tokens are drawn per circuit on Server (PartIdGenerator), so the sessions are keyed under the
    // runtime first: one circuit's on Server, the page's on WebAssembly.
    private static readonly ConditionalWeakTable<IJSRuntime, Dictionary<string, InteractionsSessionBehavior>> s_sessions = new();

    private readonly IJSRuntime jsRuntime;
    private readonly Func<OpenChangeRequest, Task<bool>> requestOpenChange;
    private readonly Func<Exception, Task> dispatchException;
    private readonly InteractionsAttachment attachment;
    private int answered;
    private int ran;
    private int running;
    private OpenChangeRelay? relay;
    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="InteractionsSessionBehavior"/> class with a token it draws.</summary>
    /// <param name="jsRuntime">The runtime the twin imports its module through.</param>
    /// <param name="idGenerator">The source of the session token.</param>
    /// <param name="requestOpenChange">Runs the popup store's open-change sequence for a request and returns whether the store applied it.</param>
    /// <param name="dispatchException">Routes an exception of a request that ran in a decision to the part.</param>
    public InteractionsSessionBehavior(
        IJSRuntime jsRuntime,
        PartIdGenerator idGenerator,
        Func<OpenChangeRequest, Task<bool>> requestOpenChange,
        Func<Exception, Task> dispatchException)
        : this(jsRuntime, idGenerator.Next(), requestOpenChange, dispatchException)
    {
    }

    // PSH-STR-01; ADR 04 Amendments 2026-10-27: a popup family's root joins the token its popup store drew, so every
    // module of the popup (interactions, focus-manager) looks up one session.
    /// <summary>Initializes a new instance of the <see cref="InteractionsSessionBehavior"/> class with a given token.</summary>
    /// <param name="jsRuntime">The runtime the twin imports its module through.</param>
    /// <param name="token">The session token, such as the popup store's <c>SessionToken</c>.</param>
    /// <param name="requestOpenChange">Runs the popup store's open-change sequence for a request and returns whether the store applied it.</param>
    /// <param name="dispatchException">Routes an exception of a request that ran in a decision to the part.</param>
    public InteractionsSessionBehavior(
        IJSRuntime jsRuntime,
        string token,
        Func<OpenChangeRequest, Task<bool>> requestOpenChange,
        Func<Exception, Task> dispatchException)
    {
        this.jsRuntime = jsRuntime;
        this.requestOpenChange = requestOpenChange;
        this.dispatchException = dispatchException;
        Token = token;
        InteractionsTwin twin = new(jsRuntime);
        twin.RequestHandler = OnRequest;
        twin.EscapeDecider = DecideEscape;
        attachment = new InteractionsAttachment(twin);
        Dictionary<string, InteractionsSessionBehavior> sessions = s_sessions.GetOrCreateValue(jsRuntime);
        lock (sessions)
        {
            sessions[token] = this;
        }
    }

    /// <summary>Gets the session token the popup's parts join; it is never rendered.</summary>
    /// <value>A token drawn once for the popup's lifetime.</value>
    public string Token { get; }

    /// <summary>Gets or sets a value indicating whether the popup is open.</summary>
    /// <value>The open state the popup committed.</value>
    public bool Open { get; set; }

    /// <summary>Gets or sets the id of the trigger the popup is anchored to.</summary>
    /// <value>The trigger's id, or <see langword="null"/> while no trigger is active.</value>
    public string? ActiveTriggerId { get; set; }

    /// <summary>Gets or sets the session token of the enclosing popup.</summary>
    /// <value>The token the enclosing popup cascades, or <see langword="null"/> at the top level.</value>
    public string? ParentToken { get; set; }

    /// <summary>Gets or sets the id of the popup element.</summary>
    /// <value>The id, or <see langword="null"/>.</value>
    public string? FloatingId { get; set; }

    /// <summary>Gets or sets a value indicating whether the list shows without a popup (<see cref="InteractionsSessionOptions.Inline"/>).</summary>
    /// <value><see langword="true"/> for an inline Combobox; otherwise, <see langword="false"/>.</value>
    public bool Inline { get; set; }

    /// <summary>Gets a value indicating whether the popup has no focus manager (<see cref="InteractionsSessionOptions.KeepsFocus"/>).</summary>
    /// <value><see langword="true"/> for a navigation menu, a tooltip and a preview card; otherwise, <see langword="false"/>.</value>
    public bool KeepsFocus { get; init; }

    /// <summary>Gets or sets a value indicating whether the popup is in its closing transition.</summary>
    /// <value><see langword="true"/> while the exit animation runs.</value>
    public bool Ending { get; set; }

    /// <summary>Gets or sets a value indicating whether the popup is mounted, sent for a root whose session clears its hovered line at the unmount.</summary>
    /// <value><see langword="true"/> while mounted; the default <see langword="false"/> is not sent.</value>
    public bool Mounted { get; set; }

    /// <summary>Gets or sets the dismissal configuration.</summary>
    /// <value>The configuration, or <see langword="null"/> when nothing dismisses the popup.</value>
    public InteractionsDismissOptions? Dismiss { get; set; }

    /// <summary>Gets or sets the last open change the popup committed.</summary>
    /// <value>
    /// The popup store's relay, or <see langword="null"/> before the popup has committed a change. A new revision set while a
    /// trigger's request runs answers that request (<c>Ran</c>), so the commit's own update carries the answer.
    /// </value>
    public OpenChangeRelay? Relay
    {
        get => relay;
        set
        {
            if (running > ran && value is not null && value.Revision != relay?.Revision)
            {
                ran = running;
            }

            relay = value;
        }
    }

    /// <summary>Gets the number of option records sent to the module since the attach, the attach's included.</summary>
    /// <value>The count, which an unchanged render does not move.</value>
    internal int Sends => attachment.Sends;

    /// <summary>Gets a task that completes when the handle is attached.</summary>
    /// <value>A task that completes after the first interactive render has attached the handle.</value>
    internal Task TwinAttached => attachment.Attached;

    /// <inheritdoc />
    /// <remarks>Releases the session handle and the twin. Idempotent.</remarks>
    public async ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        if (s_sessions.TryGetValue(jsRuntime, out Dictionary<string, InteractionsSessionBehavior>? sessions))
        {
            lock (sessions)
            {
                if (sessions.TryGetValue(Token, out InteractionsSessionBehavior? registered) && ReferenceEquals(registered, this))
                {
                    sessions.Remove(Token);
                }
            }
        }

        await attachment.DisposeAsync();
    }

    /// <summary>Attaches the session handle after the root's first render, then sends the options that changed.</summary>
    /// <returns>A task that completes when the module has the options.</returns>
    public Task AfterRenderAsync() => attachment.SyncAsync(new InteractionsTarget(null, null, Token), Unchanged, BuildOptions);

    // ADR 04 Amendments 2026-11-11 (the nested dialog's Escape on Server, PR 233's run 42954678792): the module counts a
    // press-requested open as open for Escape dismissal until C# answers the press. An accepted press is answered by its
    // commit's relay; a declined one, canceled by the consumer's callback or vetoed by its handler, commits nothing, so the
    // session answers it, as it answers every request it routes (design point 10 of M4 track 3). Base UI's store syncs the
    // open event only after an accepted change (PopoverStore.ts:139-145), so the answer also rolls back the press's
    // optimistic open event (gap 16). An accepted press that changes nothing (a click on an open NavigationMenu item) is
    // not answered: its click upgrade stands, as Base UI's dispatchOpenChange keeps it.
    // ADR 04 Amendments 2026-12-01 (the effective open state): the module counts a trigger's request in flight until the
    // session answers that it ran, committed or not: a store that changes nothing (a NavigationMenu value it already holds) or
    // a controlled root whose page ignores the value commits no relay and declines nothing. The answer is the highest number
    // run so far. A commit's relay, set in the commit path while the request runs, carries it, so a committed request costs no
    // update of its own; any other is answered after the store's sequence. A press the consumer declined also moves the
    // answered counter, as above.
    /// <summary>Finds the session a trigger's handle joins.</summary>
    /// <param name="jsRuntime">The trigger's runtime.</param>
    /// <param name="token">The session token the trigger's handle joins, or <see langword="null"/> without one.</param>
    /// <returns>The live session, or <see langword="null"/>.</returns>
    internal static InteractionsSessionBehavior? Find(IJSRuntime jsRuntime, string? token)
    {
        InteractionsSessionBehavior? session = null;
        if (token is not null && s_sessions.TryGetValue(jsRuntime, out Dictionary<string, InteractionsSessionBehavior>? sessions))
        {
            lock (sessions)
            {
                sessions.TryGetValue(token, out session);
            }
        }

        return session is null || session.disposed ? null : session;
    }

    /// <summary>Notes that a trigger's request runs, so a relay its commit sets answers it.</summary>
    /// <param name="request">The number the module gave the request, or 0 for none.</param>
    internal void BeginRun(int request)
    {
        if (request > running)
        {
            running = request;
        }
    }

    /// <summary>Answers a trigger's request once its store ran it: the session's <c>Ran</c> number moves, and the answered counter when asked.</summary>
    /// <param name="request">The number the module gave the request, or 0 for none.</param>
    /// <param name="moveAnswered"><see langword="true"/> for a press the consumer canceled or vetoed, which moves the answered counter.</param>
    /// <returns>A task that completes once the session sent its answer, at once with nothing to send.</returns>
    internal Task AnswerRunAsync(int request, bool moveAnswered)
    {
        if (running == request)
        {
            running = 0;
        }

        if (disposed || (!moveAnswered && request <= ran))
        {
            return Task.CompletedTask;
        }

        if (moveAnswered)
        {
            answered++;
        }

        ran = Math.Max(ran, request);
        return attachment.SyncAsync(new InteractionsTarget(null, null, Token), Unchanged, BuildOptions);
    }

    private static DecisionPolicy Verdict(OpenChangeEventDetails details)
    {
        if (details.IsCanceled)
        {
            return details.IsPropagationAllowed ? DecisionPolicy.Run : DecisionPolicy.Stop;
        }

        return details.IsPropagationAllowed ? DecisionPolicy.Prevent : DecisionPolicy.PreventAndStop;
    }

    private bool Unchanged(InteractionsOptions sent) =>
        sent.Session is { } session
        && session.Open == Open
        && session.Inline == Inline
        && session.Ending == Ending
        && session.Mounted == Mounted
        && string.Equals(session.ActiveTriggerId, ActiveTriggerId, StringComparison.Ordinal)
        && string.Equals(session.ParentToken, ParentToken, StringComparison.Ordinal)
        && string.Equals(session.FloatingId, FloatingId, StringComparison.Ordinal)
        && session.Answered == answered
        && session.Ran == ran
        && Equals(session.Dismiss, Dismiss)
        && Equals(sent.Relay, Relay);

    private InteractionsOptions BuildOptions() => new()
    {
        SessionToken = Token,
        Relay = Relay,
        Session = new InteractionsSessionOptions
        {
            Open = Open,
            ActiveTriggerId = ActiveTriggerId,
            ParentToken = ParentToken,
            FloatingId = FloatingId,
            Inline = Inline,
            KeepsFocus = KeepsFocus,
            Ending = Ending,
            Mounted = Mounted,
            Answered = answered,
            Ran = ran,
            Dismiss = Dismiss,
        },
    };

    // Design point 10 of M4 track 3 (settled by the orchestrator 2026-10-27; ADR 01 Amendments 2026-10-27's commit-path
    // update): every routed request is answered, a canceled one too, so the module re-arms a session that requested a
    // close. The counter moves before the store's sequence runs, so a commit's render sends it with the committed state;
    // a canceled request renders nothing, and the send below carries it alone. ADR 04 Amendments 2026-12-04 (gap 14's last
    // case): the invocation then answers with the store's result, after that send and without waiting for it, so the
    // module meets the answer with the state C# answered in.
    private async ValueTask<bool> OnRequest(InteractionsRequest request)
    {
        answered++;
        bool applied = await InteractionsRequests.RunAsync(requestOpenChange(InteractionsRequests.From(request)), dispatchException);
        _ = Observe(attachment.SyncAsync(new InteractionsTarget(null, null, Token), Unchanged, BuildOptions));
        return applied;
    }

    // WebAssembly only (the Escape decider): the request's answer is the verdict, and the update follows the store's sequence.
    private async Task AnswerAsync(Task request)
    {
        await Observe(request);
        await attachment.SyncAsync(new InteractionsTarget(null, null, Token), Unchanged, BuildOptions);
    }

    // WebAssembly only, synchronously inside the keydown: only a consumer callback that completes synchronously can cancel
    // the close or allow propagation (ADR 04 §3).
    private DecisionPolicy DecideEscape(EventSnapshot snapshot)
    {
        OpenChangeEventDetails details = new(EventReason.EscapeKey, snapshot);
        answered++;
        Task request;
        try
        {
            request = requestOpenChange(new OpenChangeRequest(false, details, false, null));
        }
        catch (Exception exception)
        {
            _ = dispatchException(exception);
            return DecisionPolicy.PreventAndStop;
        }

        _ = AnswerAsync(request);
        return Verdict(details);
    }

    private async Task Observe(Task task)
    {
        try
        {
            await task;
        }
        catch (Exception exception) when (!task.IsCanceled)
        {
            await dispatchException(exception);
        }
    }
}

/// <summary>Maps the <c>interactions</c> module's request payloads onto the requests a popup store receives.</summary>
internal static class InteractionsRequests
{
    // ADR 16 rule 7: one completed task, shared.
    /// <summary>Gets the answer of a request the store did not run.</summary>
    /// <value>A completed task whose result is <see langword="false"/>.</value>
    public static Task<bool> NotApplied { get; } = Task.FromResult(false);

    // ADR 04 Amendments 2026-12-04 (gap 14's last case): a request's answer is the store's result. A request that failed
    // answers that it applied nothing, as the focus manager's and the trigger guards' answers do; its exception goes to
    // the part, as the routing's observer sent it before, and a canceled task's is not dispatched.
    /// <summary>Waits for a routed request and returns its answer.</summary>
    /// <param name="run">The store's open-change sequence for the request.</param>
    /// <param name="dispatchException">Routes the request's exception to the part.</param>
    /// <returns>Whether the store applied the change; <see langword="false"/> when the request failed.</returns>
    public static async ValueTask<bool> RunAsync(Task<bool> run, Func<Exception, Task> dispatchException)
    {
        try
        {
            return await run;
        }
        catch (Exception exception) when (!run.IsCanceled)
        {
            await dispatchException(exception);
            return false;
        }
    }

    /// <summary>Maps a request the module reported.</summary>
    /// <param name="request">The payload.</param>
    /// <returns>The request, with the reason parsed and the trigger named by id.</returns>
    public static OpenChangeRequest From(InteractionsRequest request) => new(
        request.Open,
        new OpenChangeEventDetails(InteractionsLiterals.ParseReason(request.Reason), request.Event, Trigger(request.TriggerId)),
        request.Instant,
        null);

    /// <summary>Maps a press the module handed over or reported.</summary>
    /// <param name="open">The open state the press computed.</param>
    /// <param name="reason">The reason's literal.</param>
    /// <param name="triggerId">The pressed trigger's id.</param>
    /// <param name="interactionType">How the press happened, as its literal.</param>
    /// <param name="snapshot">The click's snapshot.</param>
    /// <returns>The request, with the interaction type mapped.</returns>
    public static OpenChangeRequest FromPress(bool open, string reason, string? triggerId, string interactionType, EventSnapshot snapshot) => new(
        open,
        new OpenChangeEventDetails(InteractionsLiterals.ParseReason(reason), snapshot, Trigger(triggerId)),
        false,
        InteractionTypeLiterals.FromLiteral(interactionType));

    private static EventTrigger? Trigger(string? id) => id is null ? null : new EventTrigger(id, null);
}
