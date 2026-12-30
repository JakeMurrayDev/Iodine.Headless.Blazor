using System.Diagnostics.CodeAnalysis;
using System.Runtime.ExceptionServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Interop;

/// <summary>
/// The C# half of one JavaScript module. A twin imports its module lazily on first use (on Server once per circuit for
/// every twin of the module), attaches parts to it
/// (<c>attach(elementOrId, options, self, references)</c> returning a handle per element), owns the single
/// <see cref="DotNetObjectReference{TValue}"/> the module calls back through, and answers the module's decision
/// points. Parts talk to twins and never to <see cref="IJSRuntime"/>.
/// </summary>
/// <typeparam name="TTwin">The concrete twin, whose public <c>[JSInvokable]</c> methods are the module's callbacks.</typeparam>
/// <typeparam name="TOptions">The module's options record, listed in <see cref="IodineJsonContext"/>.</typeparam>
internal abstract class TwinBase<[DynamicallyAccessedMembers(DynamicallyAccessedMemberTypes.PublicMethods | DynamicallyAccessedMemberTypes.NonPublicMethods)] TTwin, TOptions> : IAsyncDisposable, ITwinHandleOwner<TOptions>
    where TTwin : TwinBase<TTwin, TOptions>
    where TOptions : TwinOptions
{
    // twin.ts's resolveElement. On Server the message carries the script's stack after it.
    private const string ElementGone = "Iodine: no element for ";

    // The circuit of a page that does not come back is disposed after three minutes by default, and its twins with it; this ends
    // the loop where every import is cancelled at once, as by a test's runtime.
    private const int MaxLostImports = 10;

    private readonly IJSRuntime jsRuntime;
    private readonly string modulePath;
    private readonly JsonTypeInfo<TOptions> optionsTypeInfo;
    private readonly Dictionary<string, TwinHandle<TOptions>> handles = new(StringComparer.Ordinal);
    private ElementHandles? elementHandles;
    private DotNetObjectReference<TTwin>? selfReference;
    private Task<IJSObjectReference?>? module;
    private bool disposed;
    private bool warnedNoElement;

    /// <summary>Initializes a new instance of the <see cref="TwinBase{TTwin, TOptions}"/> class.</summary>
    /// <param name="jsRuntime">The runtime of the part's circuit or WebAssembly application.</param>
    /// <param name="modulePath">The module URL, for example <c>./_content/Iodine.Headless.Blazor/js/button.js</c>.</param>
    /// <param name="optionsTypeInfo">The entry of <typeparamref name="TOptions"/> in <see cref="IodineJsonContext"/>.</param>
    protected TwinBase(IJSRuntime jsRuntime, string modulePath, JsonTypeInfo<TOptions> optionsTypeInfo)
    {
        this.jsRuntime = jsRuntime;
        this.modulePath = modulePath;
        this.optionsTypeInfo = optionsTypeInfo;
    }

    // Issue 553 (ADR 04 Amendments 2026-12-20): the attachments that compare the element with the one they attached, since the
    // F11 audit of 2026-12-01, dispose the old handle and attach again with references of the render; their handles stay put.
    /// <summary>Gets a value indicating whether the twin's owner attaches again itself when the part's element is replaced.</summary>
    /// <value><see langword="false"/> by default: the part moves the handles on its old element to its new one.</value>
    internal bool FollowsElement { get; init; }

    /// <summary>Gets a value indicating whether the module is imported.</summary>
    /// <value><see langword="true"/> once the import has answered.</value>
    internal bool IsImported => module is { IsCompletedSuccessfully: true };

    /// <inheritdoc />
    /// <remarks>
    /// Disposes every live handle, the .NET object reference and, where the twin imported the module for itself, the module
    /// reference. Idempotent. On Server the import is the circuit's, shared by every twin of the module, and is released with
    /// the circuit. A handle whose disposal fails does not stop the others or the release of the object reference; the
    /// first such failure is rethrown at the end (audit F10).
    /// </remarks>
    public async ValueTask DisposeAsync()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;

        ExceptionDispatchInfo? failure = null;
        try
        {
            foreach (TwinHandle<TOptions> handle in handles.Values.ToArray())
            {
                try
                {
                    await handle.DisposeAsync();
                }
                catch (Exception exception)
                {
                    failure ??= ExceptionDispatchInfo.Capture(exception);
                }
            }
        }
        finally
        {
            selfReference?.Dispose();
        }

        // Issue 179 (ADR 04 Amendments 2026-11-28): on Server the module's reference is the circuit's (TwinModuleCache), so the
        // twin leaves it for the module's next twin; on WebAssembly the twin imported it for itself and releases it.
        if (!TwinModuleCache.IsShared(jsRuntime) && module is { IsCompletedSuccessfully: true, Result: { } imported })
        {
            try
            {
                await imported.DisposeAsync();
            }
            catch (JSDisconnectedException)
            {
                // The circuit is gone; nothing to release on the JavaScript side.
            }
        }

        failure?.Throw();
    }

    /// <summary>Returns the URL of a module that ships with the library.</summary>
    /// <param name="module">The module's file name without extension, for example <c>button</c>.</param>
    /// <returns><c>./_content/Iodine.Headless.Blazor/js/&lt;module&gt;.js</c>.</returns>
    protected static string LibraryModule(string module) => $"./_content/Iodine.Headless.Blazor/js/{module}.js";

    // Issue 147 ((B1), ADR 04 Amendments 2026-10-29): a part that awaits the import before building its first attach's
    // options reads them right before the attach is sent, so a change the part recorded while the import was in flight (a
    // retained close) is in them; the attach itself then follows at once.
    /// <summary>Imports the module, once, so the attach that follows is sent without waiting.</summary>
    /// <returns>A task that completes when the module is imported, or the circuit is gone.</returns>
    public async ValueTask PrepareAsync()
    {
        if (!disposed)
        {
            Task<IJSObjectReference?> import = ImportAsync();
            if (!import.IsCompletedSuccessfully)
            {
                await AnsweredAsync(import);
            }
        }
    }

    // Issue 147 ((B1), ADR 04 Amendments 2026-10-29): a call of one of the module's exports, sent at once when the module is
    // already imported, so it follows an attach already sent and precedes any render batch sent after it.
    /// <summary>Calls one of the module's exported functions, importing the module first when it is not yet imported.</summary>
    /// <typeparam name="T1">The type of the first argument.</typeparam>
    /// <typeparam name="T2">The type of the second argument.</typeparam>
    /// <typeparam name="T3">The type of the third argument.</typeparam>
    /// <param name="identifier">The export's name.</param>
    /// <param name="first">The first argument.</param>
    /// <param name="second">The second argument.</param>
    /// <param name="third">The third argument.</param>
    /// <returns>A task that completes when the call has run, or at once after the twin was disposed or the circuit is gone.</returns>
    protected async ValueTask InvokeModuleVoidAsync<T1, T2, T3>(string identifier, T1 first, T2 second, T3 third)
    {
        if (disposed)
        {
            return;
        }

        IJSObjectReference? imported = await AnsweredAsync(ImportAsync());
        if (imported is null || disposed)
        {
            return;
        }

        try
        {
            await imported.InvokeVoidAsync(identifier, first, second, third);
        }
        catch (JSDisconnectedException)
        {
            // The circuit is gone; nothing to announce.
        }
    }

    // Issue 189 (design point 10-189a (a), chosen by the user 2026-11-30): the focus manager's late options call carries the
    // target, the options, the references and their capture ids.
    /// <summary>Calls one of the module's exported functions with four arguments, as the three-argument overload does.</summary>
    /// <typeparam name="T1">The type of the first argument.</typeparam>
    /// <typeparam name="T2">The type of the second argument.</typeparam>
    /// <typeparam name="T3">The type of the third argument.</typeparam>
    /// <typeparam name="T4">The type of the fourth argument.</typeparam>
    /// <param name="identifier">The export's name.</param>
    /// <param name="first">The first argument.</param>
    /// <param name="second">The second argument.</param>
    /// <param name="third">The third argument.</param>
    /// <param name="fourth">The fourth argument.</param>
    /// <returns>A task that completes when the call has run, or at once after the twin was disposed or the circuit is gone.</returns>
    protected async ValueTask InvokeModuleVoidAsync<T1, T2, T3, T4>(string identifier, T1 first, T2 second, T3 third, T4 fourth)
    {
        if (disposed)
        {
            return;
        }

        IJSObjectReference? imported = await AnsweredAsync(ImportAsync());
        if (imported is null || disposed)
        {
            return;
        }

        try
        {
            await imported.InvokeVoidAsync(identifier, first, second, third, fourth);
        }
        catch (JSDisconnectedException)
        {
            // The circuit is gone; nothing to announce.
        }
    }

    /// <summary>
    /// Attaches the module to an element. Attaching is idempotent per element: a repeated call for the same element
    /// returns the existing handle once its attach has completed and sends nothing to JavaScript, except that a repeated
    /// call made while that attach is in flight sends its options to the handle's <c>update</c> when they differ.
    /// </summary>
    /// <param name="element">The element to attach to.</param>
    /// <param name="options">The options sent with <c>attach</c>.</param>
    /// <param name="references">
    /// The elements and script-held objects the options name by index, sent after the twin's reference; or
    /// <see langword="null"/>, or an empty instance, to send none.
    /// </param>
    /// <returns>
    /// The handle for the element; on a disposed twin, or when the element has left the page, a handle that does nothing.
    /// </returns>
    public ValueTask<TwinHandle<TOptions>> AttachAsync(ElementReference element, TOptions options, TwinReferences? references = null)
    {
        element = Current(element);
        return AttachAsync(element.Id, element, element.Id, options, references);
    }

    /// <summary>Attaches as the other overload does, for a part that attaches the same element again when it was not on the page.</summary>
    /// <param name="element">The element to attach to.</param>
    /// <param name="options">The options sent with <c>attach</c>.</param>
    /// <param name="references">The elements and script-held objects the options name by index, or <see langword="null"/>.</param>
    /// <returns>The handle for the element; on a disposed twin, a handle that does nothing.</returns>
    /// <exception cref="JSException">The element is not on the page.</exception>
    public ValueTask<TwinHandle<TOptions>> AttachOrThrowAsync(ElementReference element, TOptions options, TwinReferences? references = null)
    {
        element = Current(element);
        return AttachAsync(element.Id, element, element.Id, options, references, throwsWhenGone: true);
    }

    /// <summary>
    /// Attaches the module to the element with the given id. Used when the part has no
    /// <see cref="ElementReference"/>, which is the case when a consumer substitutes the element through a callback.
    /// </summary>
    /// <param name="elementId">The id of the element in the document.</param>
    /// <param name="options">The options sent with <c>attach</c>.</param>
    /// <param name="references">
    /// The elements and script-held objects the options name by index, sent after the twin's reference; or
    /// <see langword="null"/>, or an empty instance, to send none.
    /// </param>
    /// <returns>
    /// The handle for the element; on a disposed twin, or when no element on the page has the id, a handle that does nothing.
    /// </returns>
    public ValueTask<TwinHandle<TOptions>> AttachAsync(string elementId, TOptions options, TwinReferences? references = null)
    {
        return AttachAsync(elementId, elementId, elementCaptureId: null, options, references);
    }

    /// <summary>Attaches as the other overload does, for a part that attaches again when no element on the page had the id.</summary>
    /// <param name="elementId">The <c>id</c> attribute of the element to attach to.</param>
    /// <param name="options">The options sent with <c>attach</c>.</param>
    /// <param name="references">The elements and script-held objects the options name by index, or <see langword="null"/>.</param>
    /// <returns>The handle for the element; on a disposed twin, a handle that does nothing.</returns>
    /// <exception cref="JSException">No element on the page has the id.</exception>
    public ValueTask<TwinHandle<TOptions>> AttachOrThrowAsync(string elementId, TOptions options, TwinReferences? references = null)
    {
        return AttachAsync(elementId, elementId, elementCaptureId: null, options, references, throwsWhenGone: true);
    }

    // ADR 04 Amendments 2026-10-27 (decision 3, the token form; chosen by the user 2026-10-27): a popup Root, a tooltip
    // provider or a floating tree renders no element, so its handle is keyed by a token C# draws and never renders.
    /// <summary>
    /// Attaches the module without an element, by a token the part draws and never renders: the handle of a part that
    /// renders no element of its own. JavaScript receives <see langword="null"/> as the element and reads the token from
    /// the options. Attaching is idempotent per token, as it is per element.
    /// </summary>
    /// <param name="token">The token, for example one drawn with <c>PartIdGenerator.Next()</c>.</param>
    /// <param name="options">The options sent with <c>attach</c>, which carry the token.</param>
    /// <param name="references">
    /// The elements and script-held objects the options name by index, sent after the twin's reference; or
    /// <see langword="null"/>, or an empty instance, to send none.
    /// </param>
    /// <returns>The handle for the token; on a disposed twin, a handle that does nothing.</returns>
    public ValueTask<TwinHandle<TOptions>> AttachTokenAsync(string token, TOptions options, TwinReferences? references = null)
    {
        return AttachAsync<string?>(token, null, elementCaptureId: null, options, references);
    }

    /// <summary>
    /// Answers the probe with which JavaScript detects, per handle and at run time, whether the runtime supports a
    /// synchronous call from JavaScript into .NET. Only WebAssembly ever completes this call; Blazor Server rejects
    /// synchronous calls before they reach .NET.
    /// </summary>
    /// <returns>Always <see langword="true"/>.</returns>
    [JSInvokable]
    public bool Ping() => true;

    /// <summary>
    /// Resolves a decision point. JavaScript calls this synchronously on WebAssembly, inside the browser's event
    /// dispatch, with the snapshot of the event; the C# handler chain runs and its verdict is returned as a literal.
    /// </summary>
    /// <param name="point">The name of the decision point, for example <c>activate</c> or <c>escape</c>.</param>
    /// <param name="eventJson">The JSON of the <see cref="EventSnapshot"/> JavaScript took inside the dispatch.</param>
    /// <returns>The verdict as <c>run</c>, <c>stop</c>, <c>start</c>, <c>prevent-and-stop</c> or <c>prevent</c>.</returns>
    [JSInvokable]
    public string Decide(string point, string eventJson)
    {
        EventSnapshot snapshot = Deserialize(eventJson, IodineJsonContext.Default.EventSnapshot);
        return OnDecide(point, snapshot).ToLiteral();
    }

    /// <inheritdoc />
    void ITwinHandleOwner<TOptions>.Released(TwinHandle<TOptions> handle) => elementHandles?.Remove(handle);

    // Issue 553 (ADR 04 Amendments 2026-12-20): the part whose element changed moves every handle on the old element here, before
    // its own after-render, so the behaviors that hold the handle send their next update to the new element. The handle keeps
    // its identity: the calls made from now on wait for the attach to the new element. When the part attached the new element
    // already, the old handle is only released.
    /// <inheritdoc />
    void ITwinHandleOwner<TOptions>.Move(TwinHandle<TOptions> handle, ElementReference? element, string? id)
    {
        string? key = element?.Id ?? id;
        if (disposed || handle.IsDisposed || key is null || handle.OptionsForMove() is not { } newest)
        {
            return;
        }

        TOptions options = ForMovedElement(newest);

        if (!string.Equals(handle.Key, key, StringComparison.Ordinal) && handles.TryGetValue(key, out TwinHandle<TOptions>? there) && !ReferenceEquals(there, handle))
        {
            _ = ReleaseQuietlyAsync(handle);
            return;
        }

        if (handles.TryGetValue(handle.Key, out TwinHandle<TOptions>? listed) && ReferenceEquals(listed, handle))
        {
            handles.Remove(handle.Key);
        }

        elementHandles?.Remove(handle);
        handle.Key = key;
        handles[key] = handle;
        elementHandles?.Add(handle);

        TwinReferences? references = handle.ReferencesForMove;
        object[]? argument = references?.ToArgument();
        handle.SentOptions = options;
        handle.SentJson = null;
        handle.SentReferences = argument;
        handle.Remember(options, references);
        handle.Moving();
        handle.Rebind(MoveCoreAsync(handle.Reference, element, id, options, argument, references));
    }

    /// <summary>Runs the C# handler chain of one decision point and returns the verdict.</summary>
    /// <param name="point">The name of the decision point.</param>
    /// <param name="snapshot">The snapshot of the event being dispatched.</param>
    /// <returns>What the module should do with the dispatch.</returns>
    protected abstract DecisionPolicy OnDecide(string point, EventSnapshot snapshot);

    /// <summary>Parses a callback payload through its source-generated type information.</summary>
    /// <typeparam name="TPayload">The payload record.</typeparam>
    /// <param name="json">The JSON the module sent.</param>
    /// <param name="typeInfo">The entry of <typeparamref name="TPayload"/> in <see cref="IodineJsonContext"/>.</param>
    /// <returns>The parsed payload.</returns>
    /// <exception cref="JsonException">The JSON is not valid or deserialises to <see langword="null"/>.</exception>
    protected static TPayload Deserialize<TPayload>(string json, JsonTypeInfo<TPayload> typeInfo)
    {
        return JsonSerializer.Deserialize(json, typeInfo) ?? throw new JsonException($"The payload '{typeof(TPayload).Name}' deserialised to null.");
    }

    // ADR 04 Amendments 2026-12-03 (the pre-release audit's popup F3): a completion of an open state the part has left, which
    // on Server reaches C# after a reopen and a close the page had not applied, is dropped, and the count goes back to the
    // module, which reports the completion again under it when nothing changed since. The only message is sent for a drop;
    // each call is sent before the loop moves on and none is awaited in it, so a disposal cannot change the handles mid-loop.
    /// <summary>Determines whether a completion answers an open state the part has left; when it does, sends each handle the part's count.</summary>
    /// <param name="openRevision">The part's live count of the changes of its open input, or <see langword="null"/> to judge nothing.</param>
    /// <param name="revision">The open revision the module stamped on the completion.</param>
    /// <returns><see langword="true"/> when the completion is to be dropped; each handle was then sent <c>resync(count)</c>.</returns>
    private protected bool DropsCompletion(Func<int>? openRevision, int revision)
    {
        if (openRevision is null)
        {
            return false;
        }

        int current = openRevision();
        if (revision == current)
        {
            return false;
        }

        foreach (TwinHandle<TOptions> handle in handles.Values)
        {
            _ = handle.InvokeVoidAsync("resync", current);
        }

        return true;
    }

    // The review of 2026-12-03 and the coordinator's follow-up of the same day (ADR 16 rule 7): a completion report,
    // `{"open": bool, "revision": int}` from the transitions and collapsible modules and `{"revision": int}` from the
    // navigation-menu module's inline Viewport target, is read in place, with no record per report.
    /// <summary>Reads the <c>open</c> flag and the <c>revision</c> of a completion report's JSON, without allocating.</summary>
    /// <param name="payloadJson">The report's JSON object; one with no <c>open</c> reads <see langword="false"/>, and one with no <c>revision</c> reads 0.</param>
    /// <param name="open"><see langword="true"/> when the report ends an enter; <see langword="false"/> when it ends an exit.</param>
    /// <returns>The revision.</returns>
    /// <exception cref="JsonException">The payload is not valid.</exception>
    private protected static int ReadCompletion(string payloadJson, out bool open)
    {
        ArgumentNullException.ThrowIfNull(payloadJson);
        int length = Encoding.UTF8.GetMaxByteCount(payloadJson.Length);
        Span<byte> utf8 = length <= 256 ? stackalloc byte[length] : new byte[length];
        Utf8JsonReader reader = new(utf8[..Encoding.UTF8.GetBytes(payloadJson, utf8)]);
        if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
        {
            throw new JsonException("Iodine: a completion report must be a JSON object.");
        }

        open = false;
        int revision = 0;
        while (reader.Read() && reader.TokenType == JsonTokenType.PropertyName)
        {
            bool isOpen = reader.ValueTextEquals("open"u8);
            bool isRevision = !isOpen && reader.ValueTextEquals("revision"u8);
            reader.Read();
            if (isOpen)
            {
                open = reader.TokenType switch
                {
                    JsonTokenType.True => true,
                    JsonTokenType.False => false,
                    _ => throw new JsonException("Iodine: a completion report's `open` must be a boolean."),
                };
            }
            else if (isRevision)
            {
                if (reader.TokenType != JsonTokenType.Number || !reader.TryGetInt32(out revision))
                {
                    throw new JsonException("Iodine: a completion report's `revision` must be a 32-bit integer.");
                }
            }
            else
            {
                reader.Skip();
            }
        }

        return revision;
    }

    // The review of the issue 549 fixes, 2026-12-20, finding 3: the renderer creates the part's new element with what the part
    // rendered, which a module that owns a text from its attach on (the handover) froze at that attach; the module would take
    // the difference from C#'s text for what the person typed before it listened, and report it.
    /// <summary>Gets the options a handle attaches with to the element its part was given, from the newest it was sent.</summary>
    /// <param name="options">The newest options the handle was sent.</param>
    /// <returns>The options, the same by default.</returns>
    private protected virtual TOptions ForMovedElement(TOptions options) => options;

    // The release-readiness work of 2026-12-16: an attach joins the dictionary when it is sent, so this also releases one that
    // still waits for its answer, which the part that sent it cannot do: it has no handle yet.
    /// <summary>Disposes the handle of every element but one, for a part that has a single element at a time.</summary>
    /// <param name="key">The element reference id or element id whose handle stays, or <see langword="null"/> to keep none.</param>
    /// <returns>A task that completes once the browser let go of the other elements.</returns>
    internal ValueTask KeepOnlyAsync(string? key)
    {
        foreach (string attached in handles.Keys)
        {
            if (!string.Equals(attached, key, StringComparison.Ordinal))
            {
                return DisposeOthersAsync(key);
            }
        }

        return default;
    }

    // Generic over the target so an ElementReference reaches the interop argument array unboxed until that call.
    private async ValueTask<TwinHandle<TOptions>> AttachAsync<TTarget>(string key, TTarget elementOrId, string? elementCaptureId, TOptions options, TwinReferences? references, bool throwsWhenGone = false)
    {
        // The release-readiness review of 2026-12-16: a part that replaced its element awaits the old handle's disposal before it
        // attaches the new one, and the part can leave meanwhile. It gets what an attach overtaken by the disposal gets
        // (AttachCoreAsync), since an exception here has nobody to catch it and ends a Server circuit.
        if (disposed)
        {
            return new TwinHandle<TOptions>(key, Task.FromResult<IJSObjectReference?>(null), optionsTypeInfo, handles);
        }

        if (handles.TryGetValue(key, out TwinHandle<TOptions>? existing))
        {
            // PR 427's verifier, finding 1: a call made while an earlier forward is still sending joins the chain too.
            return existing.Attached.IsCompleted && existing.LastForward is null or { IsCompleted: true }
                ? existing
                : await ForwardAfterAttachAsync(existing, options, references);
        }

        object[]? argument = references?.ToArgument();
        Task<IJSObjectReference?> reference = AttachCoreAsync(elementOrId, options, argument, TwinReferences.CaptureIds(elementCaptureId, references), throwsWhenGone);
        // Issue 132: the handle removes itself from the twin's dictionary, so no closure is allocated per attach.
        TwinHandle<TOptions> handle = new(key, reference, optionsTypeInfo, handles, this, InteropWatch.For(jsRuntime))
        {
            SentOptions = options,
            SentReferences = argument,
        };
        handles[key] = handle;
        handle.Remember(options, references);

        // Issue 553: a handle on an element is listed by it, so that the part moves it when it gets another element.
        if (elementOrId is not null && !FollowsElement)
        {
            (elementHandles ??= ElementHandles.For(jsRuntime)).Add(handle);
        }

        try
        {
            await reference;
        }
        catch
        {
            if (handles.TryGetValue(key, out TwinHandle<TOptions>? listed) && ReferenceEquals(listed, handle))
            {
                handles.Remove(key);
            }

            elementHandles?.Remove(handle);
            throw;
        }

        // The review of the circuit fixes, 2026-12-16: an element can get the id later, unlike a reference, which names one
        // element for good. A part that keeps no disposed handle (the button) then attaches at the render after.
        if (elementOrId is string && reference.Result is null && !handle.IsDisposed)
        {
            handle.Forget();
        }

        return handle;
    }

    // Issue 553: an attach that waited past the render that replaced its element attaches the part's element now.
    private ElementReference Current(ElementReference element) =>
        FollowsElement ? element : (elementHandles ??= ElementHandles.Find(jsRuntime))?.Replacement(element) ?? element;

    // The old element's handle is released first and the new one attached after it, in one go: the messages keep their order.
    private async Task<IJSObjectReference?> MoveCoreAsync(Task<IJSObjectReference?> previous, ElementReference? element, string? id, TOptions options, object[]? argument, TwinReferences? references)
    {
        await ((Task)previous).ConfigureAwait(ConfigureAwaitOptions.ContinueOnCapturedContext | ConfigureAwaitOptions.SuppressThrowing);
        Task? released = previous.IsCompletedSuccessfully && previous.Result is { } old ? ReleaseQuietlyAsync(old, InteropWatch.For(jsRuntime)) : null;
        Task<IJSObjectReference?> attached = element is { } target
            ? AttachCoreAsync(target, options, argument, TwinReferences.CaptureIds(target.Id, references), throwsWhenGone: false)
            : AttachCoreAsync(id, options, argument, TwinReferences.CaptureIds(elementCaptureId: null, references), throwsWhenGone: false);
        if (released is not null)
        {
            await released;
        }

        return await attached;
    }

    // The review of the issue 549 fixes, 2026-12-20, finding 1: on Server a dispose the connection took is sent again (decision
    // record 21); the new element's handle waits for the release, and waited for the interop's minute.
    private static async Task ReleaseQuietlyAsync(IJSObjectReference handle, InteropWatch? watch)
    {
        try
        {
            if (watch is null)
            {
                await handle.InvokeVoidAsync("dispose");
            }
            else
            {
                await TwinHandle<TOptions>.DisposeWatchedAsync(watch, handle);
            }

            await handle.DisposeAsync();
        }
        catch (Exception exception) when (exception is JSDisconnectedException or OperationCanceledException or JSException)
        {
            // The old element's handle is gone with its circuit, or with its element.
        }
    }

    private static async Task ReleaseQuietlyAsync(TwinHandle<TOptions> handle)
    {
        try
        {
            await handle.DisposeAsync();
        }
        catch (JSException)
        {
            // The old element's handle is gone with its element.
        }
    }

    private async ValueTask DisposeOthersAsync(string? key)
    {
        foreach (TwinHandle<TOptions> handle in handles.Values.ToArray())
        {
            if (!string.Equals(handle.Key, key, StringComparison.Ordinal))
            {
                await handle.DisposeAsync();
            }
        }
    }

    // Issue 132 (design point 10-132a (b), chosen by the user 2026-11-28; ADR 04 Amendments 2026-11-28): a render that
    // re-attaches the element while its attach is in flight gets the handle once that attach completed (its failure
    // included), so a part that signals "attached" afterwards follows the module; and the options it brings, which the
    // part now counts as sent, go to `update` when they differ from the last sent in that window (ADR 16 rule 7). The
    // forwards keep call order by chaining each on the one before it, since the continuations of one task run in no
    // guaranteed order.
    private async ValueTask<TwinHandle<TOptions>> ForwardAfterAttachAsync(TwinHandle<TOptions> existing, TOptions options, TwinReferences? references)
    {
        Task forward = ForwardCoreAsync(existing, existing.LastForward, options, references);
        existing.LastForward = forward;
        await forward;
        return existing;
    }

    private async Task ForwardCoreAsync(TwinHandle<TOptions> handle, Task? previous, TOptions options, TwinReferences? references)
    {
        // The part's updates sent before this call; one sent after it carries newer options than this forward.
        int partUpdates = handle.PartUpdates;
        string json = JsonSerializer.Serialize(options, optionsTypeInfo);
        object[]? argument = references?.ToArgument();
        await handle.Attached;
        if (previous is not null)
        {
            // An earlier forward's failure is its own caller's.
            await previous.ConfigureAwait(ConfigureAwaitOptions.ContinueOnCapturedContext | ConfigureAwaitOptions.SuppressThrowing);
        }

        if (handle.PartUpdates != partUpdates)
        {
            return;
        }

        handle.SentJson ??= handle.SentOptions is { } sent ? JsonSerializer.Serialize(sent, optionsTypeInfo) : null;
        if (json != handle.SentJson || !SameReferences(argument, handle.SentReferences))
        {
            handle.SentOptions = options;
            handle.SentJson = json;
            handle.SentReferences = argument;
            await handle.SendAsync(options, references);
        }
    }

    private static bool SameReferences(object[]? next, object[]? sent)
    {
        if (next is null || sent is null)
        {
            return next is null && sent is null;
        }

        if (next.Length != sent.Length)
        {
            return false;
        }

        for (int index = 0; index < next.Length; index++)
        {
            if (!Equals(next[index], sent[index]))
            {
                return false;
            }
        }

        return true;
    }

    // A JSDisconnectedException means the Server circuit is gone and the part is being torn down: the attach yields
    // a handle that is already a no-op rather than an exception in OnAfterRenderAsync (null = disconnected). ADR 04
    // Amendments 2026-10-29 (gap 17 of M4 track 5): so does an attach whose twin was disposed while it was in flight,
    // since the part that left took its element with it ("no element for the reference"). The release-readiness review of
    // 2026-12-16: a part that stays can lose its element too while the module loads (items arrive and take a menu's Empty part,
    // `Enabled` goes off). The handle then does nothing, as that of an element that left right after its attach. So does an id that
    // names no element, which only a substitute's attach sends: the element may have left, or the substitute never put the id on
    // one. The script cannot tell which, so development warnings name the id. A site that attaches again catches the exception.
    private async Task<IJSObjectReference?> AttachCoreAsync<TTarget>(TTarget elementOrId, TOptions options, object[]? references, string?[]? captures, bool throwsWhenGone)
    {
        // The awaited method is entered only when there is something to wait for, as its task is an allocation.
        Task<IJSObjectReference?> import = ImportAsync();
        IJSObjectReference? imported = import.IsCompletedSuccessfully ? import.Result : await AnsweredAsync(import);
        if (imported is null || disposed)
        {
            return null;
        }

        selfReference ??= DotNetObjectReference.Create((TTwin)this);

        try
        {
            // ADR 04 Amendments 2026-10-27: the references follow the twin's reference only when there are some. Amendments
            // 2026-10-28 (design point 9 of M4 track 8): the capture ids follow them whenever an element crosses, the
            // references argument then being null when there are none. An id or a token whose references hold no element sends
            // three arguments, or four with script-held references.
            string json = JsonSerializer.Serialize(options, optionsTypeInfo);
            InteropWatch? watch = InteropWatch.For(jsRuntime);
            if (watch is not null)
            {
                return await AttachWatchedAsync(watch, imported, elementOrId, json, references, captures);
            }

            if (captures is not null)
            {
                return await imported.InvokeAsync<IJSObjectReference>("attach", elementOrId, json, selfReference, references, captures);
            }

            return references is null
                ? await imported.InvokeAsync<IJSObjectReference>("attach", elementOrId, json, selfReference)
                : await imported.InvokeAsync<IJSObjectReference>("attach", elementOrId, json, selfReference, references);
        }
        catch (JSDisconnectedException)
        {
            return null;
        }
        catch (JSException exception) when (disposed || (!throwsWhenGone && exception.Message.Contains(ElementGone, StringComparison.Ordinal)))
        {
            if (DevelopmentWarnings.IsEnabled && !disposed && !warnedNoElement && elementOrId is string id)
            {
                warnedNoElement = true;
                _ = WarnNoElementAsync(id);
            }

            return null;
        }
    }

    // Issue 549 (decision record 21): on Server the watch proves an attach lost when the page answers a later question and not
    // the attach, which the connection took or whose answer it took. The attach goes again with `true` after the arguments of the
    // first, absent ones as null; the page makes the handle, or returns the one it made (`keyedAttach` in twin.ts).
    private async Task<IJSObjectReference?> AttachWatchedAsync<TTarget>(InteropWatch watch, IJSObjectReference imported, TTarget elementOrId, string json, object[]? references, string?[]? captures)
    {
        for (int lost = 0; ; lost++)
        {
            object?[] arguments = lost > 0
                ? [elementOrId, json, selfReference, references, captures, InteropWatch.Again]
                : captures is not null
                    ? [elementOrId, json, selfReference, references, captures]
                    : references is null ? [elementOrId, json, selfReference] : [elementOrId, json, selfReference, references];
            InteropRound? round = null;
            try
            {
                (round, Task<IJSObjectReference> call) = watch.Send<IJSObjectReference>(imported, "attach", arguments);
                return await call;
            }
            catch (OperationCanceledException) when (round is { IsLost: true })
            {
                // A part that left meanwhile has no element to attach; it gets what an attach overtaken by its disposal gets.
                if (disposed || lost == InteropWatch.MaxResends)
                {
                    return null;
                }
            }
        }
    }

    private async Task WarnNoElementAsync(string id)
    {
        try
        {
            await jsRuntime.InvokeVoidAsync("console.error", $"Iodine: no element has the id '{id}' of a part, so the part's script does nothing. This is expected when the element was just removed. Otherwise, put the attributes that `Render` or `RenderFunction` receives, the id included, on the element it renders.");
        }
        catch (Exception exception) when (exception is JSException or JSDisconnectedException or OperationCanceledException)
        {
            // A development aid only.
        }
    }

    // The review of the lost answers, 2026-12-17 (ADR 04 Amendments of that day): a connection that drops while a module loads takes
    // the import or its answer with it, and the interop cancels the call once its time limit has passed. Many parts keep their
    // attach and never ask again, so the import is made again here, for all of them: it has no effect of its own, unlike an
    // attach, which may have arrived although its answer did not. What changed meanwhile the parts send after their attach, as
    // for any attach in flight.
    private async Task<IJSObjectReference?> AnsweredAsync(Task<IJSObjectReference?> import)
    {
        for (int lost = 0; ; lost++)
        {
            try
            {
                return await import;
            }
            catch (OperationCanceledException) when (!disposed && lost < MaxLostImports)
            {
                import = ImportAsync();
            }
        }
    }

    private Task<IJSObjectReference?> ImportAsync()
    {
        // The release-readiness work of 2026-12-17: a failed import is not kept here either, so the next attach imports again.
        // The review of the issue 549 fixes, 2026-12-20, finding 6: on Server a call that asks while the circuit's import is on its
        // way gets a completion of its own, completed in the order the calls asked (TwinModuleCache), so an export called after an
        // attach still goes after it once the import answers (issue 189's order). Two awaits of one task do not keep that order:
        // the second continuation runs elsewhere when no context orders it. WebAssembly imports once per twin, on one thread.
        if (module is null or { IsFaulted: true } or { IsCanceled: true } || (!module.IsCompleted && TwinModuleCache.IsShared(jsRuntime)))
        {
            // Issue 90: the runtime reports itself to the page at its first import (development warnings only).
            RuntimePageMarker.MarkOnce(jsRuntime);
            module = TwinModuleCache.ImportAsync(jsRuntime, modulePath);
        }

        return module;
    }
}
