using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using Microsoft.JSInterop.Infrastructure;

namespace Iodine.Headless.Blazor.Interop;

/// <summary>
/// The handle of one attached element: the JavaScript object the module returned from <c>attach</c>, with
/// <see cref="UpdateAsync"/> to send new options and the references they name, <see cref="ReadAsync"/> for a value the
/// module's handle answers, and an idempotent <see cref="DisposeAsync"/> to detach.
/// </summary>
/// <typeparam name="TOptions">The options record of the module.</typeparam>
internal sealed class TwinHandle<TOptions> : IAsyncDisposable, IElementHandle
    where TOptions : TwinOptions
{
    private readonly JsonTypeInfo<TOptions> optionsTypeInfo;
    private readonly Dictionary<string, TwinHandle<TOptions>> owner;
    private readonly ITwinHandleOwner<TOptions>? twin;
    private readonly InteropWatch? watch;
    // Only with a watch: an update sent again and a later one go out in the order their sends are decided.
    private readonly Lock? sendGate;
    private Task<IJSObjectReference?> reference;
    private bool disposed;
    private int sends;

    // Issue 553: what a handle moved to another element attaches with.
    private TOptions? latestOptions;
    private TOptions? completeOptions;
    private TwinReferences? latestReferences;

    /// <summary>Initializes a new instance of the <see cref="TwinHandle{TOptions}"/> class.</summary>
    /// <param name="key">The element reference id, element id or token the handle is attached to.</param>
    /// <param name="reference">The pending JavaScript handle; <see langword="null"/> when the circuit disconnected before <c>attach</c> completed.</param>
    /// <param name="optionsTypeInfo">The source-generated type information of <typeparamref name="TOptions"/>.</param>
    /// <param name="owner">The twin's handles by key, from which the handle removes itself once when it is disposed.</param>
    /// <param name="twin">The twin that moves the handle to another element and lists it by its element, or <see langword="null"/> for a handle that does nothing.</param>
    /// <param name="watch">The watch of the Server circuit, which proves a call lost; <see langword="null"/> on WebAssembly.</param>
    internal TwinHandle(string key, Task<IJSObjectReference?> reference, JsonTypeInfo<TOptions> optionsTypeInfo, Dictionary<string, TwinHandle<TOptions>> owner, ITwinHandleOwner<TOptions>? twin = null, InteropWatch? watch = null)
    {
        Key = key;
        this.reference = reference;
        this.optionsTypeInfo = optionsTypeInfo;
        this.owner = owner;
        this.twin = twin;
        this.watch = watch;
        sendGate = watch is null ? null : new Lock();
    }

    /// <inheritdoc />
    /// <remarks>
    /// The element reference id, element id or token; the twin uses it to make a repeated attach of the same element or token a
    /// no-op. Once the handle was moved to another element, the new element's.
    /// </remarks>
    public string Key { get; internal set; }

    /// <inheritdoc />
    IElementHandle? IElementHandle.NextOnElement { get; set; }

    /// <summary>Gets a value indicating whether <see cref="DisposeAsync"/> has run.</summary>
    /// <value><see langword="true"/> once disposed; otherwise <see langword="false"/>.</value>
    public bool IsDisposed => disposed;

    // Issue 132 (design point 10-132a (b), chosen by the user 2026-11-28): a repeated attach made while the attach is in
    // flight awaits it, then sends its options when they differ from the options and references last sent in that window.
    /// <summary>Gets the task of the module's <c>attach</c>, which completes when the handle exists in JavaScript.</summary>
    internal Task Attached => reference;

    /// <summary>Gets or sets the options sent with <c>attach</c>, or by the last repeated attach that forwarded its own.</summary>
    internal TOptions? SentOptions { get; set; }

    /// <summary>Gets or sets the JSON of <see cref="SentOptions"/>, serialized only when a repeated attach compares with it.</summary>
    internal string? SentJson { get; set; }

    /// <summary>Gets or sets the references argument sent with those options, or <see langword="null"/> when none were sent.</summary>
    internal object[]? SentReferences { get; set; }

    /// <summary>Gets or sets the last forward of a repeated attach, which the next one waits for so the forwards keep call order.</summary>
    internal Task? LastForward { get; set; }

    // PR 427's CI (run 46175183428, menu.filter-submenu.spec.ts:507): a forward is older than any update the part sent after
    // the repeated attach that carries it, so it is dropped then.
    /// <summary>Gets the number of updates the part sent through <see cref="UpdateAsync"/>.</summary>
    internal int PartUpdates { get; private set; }

    /// <summary>Gets the references sent with the newest options.</summary>
    internal TwinReferences? ReferencesForMove => latestReferences;

    /// <summary>Gets the task of the handle's newest attach.</summary>
    internal Task<IJSObjectReference?> Reference => reference;

    /// <inheritdoc />
    /// <remarks>
    /// Calls the module's <c>dispose</c> and releases the JavaScript reference. Idempotent: a second call does nothing. A
    /// handle whose <c>attach</c> failed has nothing in JavaScript to dispose; its failure belongs to the attach's caller,
    /// so the disposal completes quietly (audit F10). So does a call that times out because the client is away.
    /// </remarks>
    public async ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        Release();

        // The newest attach: a move started before the disposal ends with the new element's handle, which goes too.
        Task<IJSObjectReference?> attached = reference;
        await ((Task)attached).ConfigureAwait(ConfigureAwaitOptions.ContinueOnCapturedContext | ConfigureAwaitOptions.SuppressThrowing);
        if (!attached.IsCompletedSuccessfully || attached.Result is not { } handle)
        {
            return;
        }

        try
        {
            if (watch is null)
            {
                await handle.InvokeVoidAsync("dispose");
            }
            else
            {
                await DisposeWatchedAsync(watch, handle);
            }

            await handle.DisposeAsync();
        }
        catch (Exception exception) when (exception is JSDisconnectedException or OperationCanceledException)
        {
            // The circuit is gone, or it ended, or the call timed out because the client is away, while this call waited for
            // its answer. Nobody can act on it, and the page has discarded or will discard the module and its handles. Blazor
            // ignores a canceled render or event handler, but a component whose disposal throws ends the circuit, so a user
            // who is only away could not come back to it.
        }
    }

    // ADR 04 Amendments 2026-11-26 (issue 312, chosen by the user 2026-11-26): a read the handle answers with a JSON string,
    // deserialized by the source-generated context (ADR 16 rule 4), so the interop result is always a string.
    /// <summary>Calls a method of the module's handle that answers a JSON string, and deserializes the answer.</summary>
    /// <typeparam name="TResult">The type of the answer.</typeparam>
    /// <param name="identifier">The name of the handle's method.</param>
    /// <param name="resultTypeInfo">The source-generated type information of <typeparamref name="TResult"/>.</param>
    /// <returns>
    /// The answer, or <see langword="null"/> when the method answered <see langword="null"/>, once disposed, when a dispose
    /// overtakes the call, or once the circuit is gone.
    /// </returns>
    public async ValueTask<TResult?> ReadAsync<TResult>(string identifier, JsonTypeInfo<TResult> resultTypeInfo)
        where TResult : class
    {
        if (disposed)
        {
            return null;
        }

        IJSObjectReference? handle = await reference;
        if (handle is null)
        {
            return null;
        }

        try
        {
            string? json = await handle.InvokeAsync<string?>(identifier);
            return json is null ? null : JsonSerializer.Deserialize(json, resultTypeInfo);
        }
        catch (JSDisconnectedException)
        {
            // The circuit is gone; the browser has already discarded the module and its handles.
            return null;
        }
        catch (Exception exception) when (disposed && exception is JSException or ObjectDisposedException)
        {
            // PR 380's verifier nit 4: a dispose overtook the read; the module's handle or the reference is gone.
            return null;
        }
    }

    // ADR 04 Amendments 2026-12-03: the `transitions` handle's `resync`, sent only when the twin dropped a completion.
    /// <summary>Calls a method of the module's handle that takes one number and answers nothing.</summary>
    /// <param name="identifier">The name of the handle's method.</param>
    /// <param name="argument">The number to pass.</param>
    /// <returns>A task that completes when the call has been made; a no-op once disposed, once the circuit is gone, or when a dispose overtakes it.</returns>
    public async Task InvokeVoidAsync(string identifier, int argument)
    {
        if (disposed)
        {
            return;
        }

        IJSObjectReference? handle = await reference;
        if (handle is null)
        {
            return;
        }

        try
        {
            await handle.InvokeVoidAsync(identifier, argument);
        }
        catch (JSDisconnectedException)
        {
            // The circuit is gone; the browser has already discarded the module and its handles.
        }
        catch (Exception exception) when (disposed && exception is JSException or ObjectDisposedException)
        {
            // A dispose overtook the call; the module's handle or the reference is gone.
        }
    }

    // ADR 04 Amendments 2026-12-30, "C# asks the page about a command": sent once. By a second question the page could show another state.
    /// <summary>Asks a method of the module's handle a question about a number.</summary>
    /// <param name="identifier">The name of the handle's method, which answers a string for yes and <see langword="null"/> for no.</param>
    /// <param name="argument">The number to pass.</param>
    /// <returns><see langword="false"/> also where no answer can come: the handle or the circuit is gone, or the connection lost the question.</returns>
    public async Task<bool> AskAsync(string identifier, int argument)
    {
        if (disposed || await reference is not { } handle)
        {
            return false;
        }

        try
        {
#pragma warning disable IOD2005 // An argument of a JS interop call, which takes objects.
            Task<string?> answer = watch is null ? handle.InvokeAsync<string?>(identifier, argument).AsTask() : watch.Send<string?>(handle, identifier, [argument]).Call;
#pragma warning restore IOD2005
            return await answer is not null;
        }
        catch (Exception exception) when (exception is JSDisconnectedException or OperationCanceledException || (disposed && exception is JSException or ObjectDisposedException))
        {
            return false;
        }
    }

    /// <summary>Sends new options to the module's <c>update</c>. A no-op once disposed, once the circuit is gone, or when a dispose overtakes it.</summary>
    /// <param name="options">The options record to serialize and send.</param>
    /// <param name="references">
    /// The elements and script-held objects the options name by index, sent after the options string; or
    /// <see langword="null"/>, or an empty instance, to send none.
    /// </param>
    /// <returns>A task that completes when the module has applied the options.</returns>
    public ValueTask UpdateAsync(TOptions options, TwinReferences? references = null)
    {
        if (!disposed)
        {
            PartUpdates++;
        }

        return SendAsync(options, references);
    }

    /// <inheritdoc />
    void IElementHandle.MoveTo(ElementReference? element, string? id) => twin?.Move(this, element, id);

    /// <summary>Ends a handle whose attach found no element, so a later attach under the same key is sent.</summary>
    internal void Forget()
    {
        disposed = true;
        Release();
    }

    // Issue 553: an update can leave out what has not changed (CompositeOptions.Items), so the options of a moved handle's attach
    // complete the newest ones with the last that carried everything.
    /// <summary>Gets the options a move attaches the handle with: the newest it was sent, completed with what those left out.</summary>
    /// <returns>The options, or <see langword="null"/> before any was sent.</returns>
    internal TOptions? OptionsForMove() =>
        latestOptions is not { } latest ? null
        : latest.IsComplete || completeOptions is null ? latest
        : (TOptions)latest.CompleteWith(completeOptions);

    /// <summary>Records the options and references the module's handle has, as an attach or an update sends them.</summary>
    /// <param name="options">The options.</param>
    /// <param name="references">The references, or <see langword="null"/>.</param>
    internal void Remember(TOptions options, TwinReferences? references)
    {
        latestOptions = options;
        latestReferences = references;
        if (options.IsComplete)
        {
            completeOptions = options;
        }
    }

    /// <summary>Points the handle at the attach of its new element; the calls made from here on go to it.</summary>
    /// <param name="next">The attach to the new element, which first releases the old element's handle.</param>
    internal void Rebind(Task<IJSObjectReference?> next) => reference = next;

    // The review of the issue 549 fixes, 2026-12-20, finding 1: an update the watch proves lost after the handle moved was sent
    // again to the old element's handle, which the move releases: its reference threw once released, and the exception ended the
    // circuit; before that, the update went to a handle on its way out. The move's attach carries the newest options the handle
    // was sent, so the updates sent before it are no longer the handle's last, and none is sent again.
    /// <summary>Notes that the handle moves to another element, whose attach carries the options of every update sent before.</summary>
    internal void Moving()
    {
        if (sendGate is null)
        {
            return;
        }

        lock (sendGate)
        {
            sends++;
        }
    }

    /// <summary>Sends options to the module's <c>update</c> as <see cref="UpdateAsync"/> does, without counting it as the part's.</summary>
    /// <param name="options">The options record to serialize and send.</param>
    /// <param name="references">The elements and script-held objects the options name by index.</param>
    /// <returns>A task that completes when the module has applied the options.</returns>
    internal async ValueTask SendAsync(TOptions options, TwinReferences? references)
    {
        if (disposed)
        {
            return;
        }

        Remember(options, references);
        IJSObjectReference? handle = await reference;
        if (handle is null)
        {
            return;
        }

        try
        {
            // ADR 04 Amendments 2026-10-27: the references follow the options string only when there are some; Amendments
            // 2026-10-28: their capture ids follow them when one of them is an element.
            // ADR 04 Amendments 2026-12-01 (the tail await, combined with the infrastructure audit's F9): the `update` is
            // issued here, on the caller's context; the await is the method's last act and its continuation runs only the catch
            // filters below, so it does not capture the context. On Server a captured continuation allocated on every send, a
            // combobox keystroke's acknowledgement included (combobox.virtualize.spec.ts's budget, ADR 16 rule 7); every
            // caller that awaits this resumes on its own context.
            string json = JsonSerializer.Serialize(options, optionsTypeInfo);
            object[]? argument = references?.ToArgument();
            string?[]? captures = TwinReferences.CaptureIds(elementCaptureId: null, references);
            if (watch is not null)
            {
                await SendWatchedAsync(watch, handle, json, argument, captures).ConfigureAwait(false);
            }
            else if (argument is null)
            {
                await handle.InvokeVoidAsync("update", json).ConfigureAwait(false);
            }
            else if (captures is null)
            {
                await handle.InvokeVoidAsync("update", json, argument).ConfigureAwait(false);
            }
            else
            {
                await handle.InvokeVoidAsync("update", json, argument, captures).ConfigureAwait(false);
            }
        }
        catch (JSDisconnectedException)
        {
            // The circuit is gone; the browser has already discarded the module and its handles.
        }
        catch (Exception exception) when (disposed && exception is JSException or ObjectDisposedException)
        {
            // PR 380's verifier nit 4: a dispose overtook the update; the module's handle or the reference is gone.
        }
    }

    // A dispose the watch proved lost goes again: the page disposes a handle once.
    /// <summary>Calls the <c>dispose</c> of a module's handle, again when the watch proves it lost, at most <see cref="InteropWatch.MaxResends"/> times.</summary>
    /// <param name="watch">The watch of the Server circuit.</param>
    /// <param name="handle">The module's handle.</param>
    /// <returns>A task that completes when the page answered; it fails as the interop's call does.</returns>
    internal static async Task DisposeWatchedAsync(InteropWatch watch, IJSObjectReference handle)
    {
        for (int lost = 0; ; lost++)
        {
            InteropRound? round = null;
            try
            {
                (round, Task<IJSVoidResult> call) = watch.Send<IJSVoidResult>(handle, "dispose", null);
                await call;
                return;
            }
            catch (OperationCanceledException) when (round is { IsLost: true } && lost < InteropWatch.MaxResends)
            {
            }
        }
    }

    // A moved handle's key may since belong to another handle of the twin; only this one is taken out.
    private void Release()
    {
        if (owner.TryGetValue(Key, out TwinHandle<TOptions>? listed) && ReferenceEquals(listed, this))
        {
            owner.Remove(Key);
        }

        twin?.Released(this);
    }

    // Issue 549 (decision record 21): an update the watch proved lost goes again with `true` after the arguments of the first,
    // absent ones as null, while it is the handle's last; a later one carries newer options. The page applies it unless it
    // applied those options last (`keyedAttach` in twin.ts). Whether it is still the last and its sending are one step under
    // the send lock, so a later update goes after it or makes it unneeded, and never goes between. The continuation captures
    // no context, as above: the update is sent again on the context that cancelled it, the watch's question's.
    private async Task SendWatchedAsync(InteropWatch watch, IJSObjectReference handle, string json, object[]? argument, string?[]? captures)
    {
        object?[] arguments = argument is null ? [json] : captures is null ? [json, argument] : [json, argument, captures];
        int send;
        InteropRound round;
        Task<IJSVoidResult> call;
        lock (sendGate!)
        {
            send = ++sends;
            (round, call) = watch.Send<IJSVoidResult>(handle, "update", arguments);
        }

        for (int lost = 0; ; lost++)
        {
            try
            {
                await call.ConfigureAwait(false);
                return;
            }
            catch (OperationCanceledException) when (round.IsLost)
            {
                lock (sendGate)
                {
                    if (disposed || send != sends || lost == InteropWatch.MaxResends)
                    {
                        return;
                    }

                    (round, call) = watch.Send<IJSVoidResult>(handle, "update", [json, argument, captures, InteropWatch.Again]);
                }
            }
        }
    }
}


/// <summary>The twin of a handle: what lists the handle by its element and moves it to another.</summary>
/// <typeparam name="TOptions">The options record of the module.</typeparam>
internal interface ITwinHandleOwner<TOptions>
    where TOptions : TwinOptions
{
    /// <summary>Takes a disposed handle out of the list of its element.</summary>
    /// <param name="handle">The handle.</param>
    void Released(TwinHandle<TOptions> handle);

    /// <summary>Detaches a handle from its element and attaches it to another, with the newest options it was sent.</summary>
    /// <param name="handle">The handle.</param>
    /// <param name="element">The new element, or <see langword="null"/> to attach by <paramref name="id"/>.</param>
    /// <param name="id">The id of the new element, when <paramref name="element"/> is <see langword="null"/>.</param>
    void Move(TwinHandle<TOptions> handle, ElementReference? element, string? id);
}
