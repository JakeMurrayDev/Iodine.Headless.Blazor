using System.Collections.Concurrent;
using System.Reflection;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

// The recording runtime below is a test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>A browser that attaches every behavior at once and keeps the newest options each one was sent.</summary>
internal sealed class RecordingRuntime : IJSRuntime
{
    private readonly List<(string? Module, TaskCompletionSource Answer)> unanswered = [];
    private readonly HashSet<string> imported = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, bool> lostCalls = new(StringComparer.Ordinal);

    private int inFlight;
    private int answered;

    /// <summary>Gets the behaviors the browser holds.</summary>
    public RecordedBehaviors Behaviors { get; } = new();

    /// <summary>Gets or sets the identifier whose calls wait for <see cref="Gate"/>: <c>import</c>, or a module's <c>attach</c>.</summary>
    public string? Held { get; set; }

    /// <summary>Gets the gate the held calls wait for.</summary>
    public TaskCompletionSource Gate { get; } = new();

    /// <summary>
    /// Gets or sets the identifier whose first call for each module, and each element of an attach, is lost with the connection:
    /// the interop cancels it once its time limit has passed.
    /// </summary>
    public string? Lost { get; set; }

    /// <summary>Gets or sets a value indicating whether the circuit is gone: every call fails as the framework fails it.</summary>
    public bool Disconnected { get; set; }

    /// <summary>Gets or sets a value indicating whether the page removed the tree: an attach sent from then on finds no element.</summary>
    public bool ElementsGone { get; set; }

    /// <summary>Gets the modules a part attached after the page removed the tree: its twin was not disposed when the module came.</summary>
    public ConcurrentQueue<string> AttachedAfterRemoval { get; } = new();

    /// <summary>
    /// Gets or sets the elements the page removed while the tree stayed, by their reference's id or their own: an attach sent to
    /// one finds none.
    /// </summary>
    public IReadOnlySet<string>? Removed { get; set; }

    /// <summary>Gets the number of answers the browser had given when the last attach to an element was sent, by the element's id.</summary>
    public ConcurrentDictionary<string, int> AttachSentAfter { get; } = new(StringComparer.Ordinal);

    /// <summary>Gets or sets a value indicating whether every call waits for an <see cref="AnswerNext"/> of its own.</summary>
    public bool Stepwise { get; set; }

    /// <summary>Gets or sets the module that loads slowly: its import is answered once the tree is gone and no other call waits.</summary>
    public string? Slow { get; set; }

    /// <summary>Gets the modules imported so far.</summary>
    public IReadOnlyCollection<string> Imported => imported;

    /// <summary>Gets the number of calls that have not returned yet.</summary>
    public int InFlight => Volatile.Read(ref inFlight);

    // A library call continues on any thread, so calls can be counted, and behaviors added, from several at once.
    private async ValueTask<TValue> CountAsync<TValue>(ValueTask<TValue> call)
    {
        Interlocked.Increment(ref inFlight);
        try
        {
            return await call;
        }
        finally
        {
            Interlocked.Decrement(ref inFlight);
        }
    }

    private async ValueTask<TValue> Answer<TValue>(string identifier, object?[]? args)
    {
        string? path = string.Equals(identifier, "import", StringComparison.Ordinal) ? (string)args![0]! : null;
        LoseFirst(identifier, path);
        await BeforeAsync(identifier, path?[(path.LastIndexOf('/') + 1)..]);
        return path is null ? default! : (TValue)(object)new Module(this, path);
    }

    private void LoseFirst(string identifier, string? call)
    {
        if (string.Equals(identifier, Lost, StringComparison.Ordinal) && lostCalls.TryAdd(call ?? string.Empty, true))
        {
            throw new TaskCanceledException("The interop call timed out.");
        }
    }

    private Task BeforeAsync(string identifier, string? module = null)
    {
        if (Disconnected)
        {
            throw new JSDisconnectedException("JavaScript interop calls cannot be issued at this time. This is because the circuit has disconnected and is being disposed.");
        }

        if (Stepwise)
        {
            TaskCompletionSource answer = new();
            lock (unanswered)
            {
                unanswered.Add((module, answer));
                if (module is not null)
                {
                    imported.Add(module);
                }
            }

            return answer.Task;
        }

        return string.Equals(identifier, Held, StringComparison.Ordinal) ? Gate.Task : Task.CompletedTask;
    }

    /// <summary>Answers the oldest call that waits, as the browser answers the calls of a Server circuit one after another.</summary>
    /// <returns><see langword="true"/> when a call waited; otherwise, <see langword="false"/>.</returns>
    public bool AnswerNext()
    {
        TaskCompletionSource answer;
        lock (unanswered)
        {
            int next = unanswered.FindIndex(call => call.Module is null || !string.Equals(call.Module, Slow, StringComparison.Ordinal));
            if (next < 0)
            {
                if (!ElementsGone || unanswered.Count == 0)
                {
                    return false;
                }

                next = 0;
            }

            answered++;
            answer = unanswered[next].Answer;
            unanswered.RemoveAt(next);
        }

        answer.SetResult();
        return true;
    }

    public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => CountAsync(Answer<TValue>(identifier, args));

    public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => CountAsync(Answer<TValue>(identifier, args));

    private sealed class Module(RecordingRuntime runtime, string path) : IJSObjectReference
    {
        private async ValueTask<TValue> Answer<TValue>(string identifier, object?[]? args)
        {
            runtime.Behaviors.AddReferences(args);
            if (typeof(TValue) == typeof(IJSObjectReference) && args is [ElementReference target, ..])
            {
                runtime.AttachSentAfter[target.Id] = Volatile.Read(ref runtime.answered);
            }

            string? named = args is [ElementReference element, ..] ? element.Id : args is [string elementId, ..] ? elementId : null;
            bool gone = typeof(TValue) == typeof(IJSObjectReference) && named is not null && (runtime.ElementsGone || runtime.Removed?.Contains(named) is true);
            if (gone && runtime.ElementsGone)
            {
                runtime.AttachedAfterRemoval.Enqueue(path);
            }

            runtime.LoseFirst(identifier, $"{path} {named}");
            await runtime.BeforeAsync(typeof(TValue) == typeof(IJSObjectReference) ? "attach" : identifier);
            if (gone)
            {
                // The page answers it in its turn, like every other call.
                throw new JSException(args is [string, ..] ? $"Iodine: no element for id '{named}'" : "Iodine: no element for the reference");
            }

            if (typeof(TValue) != typeof(IJSObjectReference))
            {
                return default!;
            }

            // The options are the last text argument; a first one is the element's id.
            Handle handle = new(runtime, path[(path.LastIndexOf('/') + 1)..], args?.OfType<string>().LastOrDefault() ?? "{}");
            handle.References = ReferencesOf(args);
            handle.Target = args is [ElementReference attached, ..] ? attached.Id : args is [string id, _, ..] ? id : null;
            runtime.Behaviors.Add(handle);
            return (TValue)(object)handle;
        }

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => runtime.CountAsync(Answer<TValue>(identifier, args));

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => runtime.CountAsync(Answer<TValue>(identifier, args));

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    // The attached element's capture id comes first, then one for each reference; an update attaches none.
    private static string?[] ReferencesOf(object?[]? args) => args?.OfType<string?[]>().LastOrDefault() is { Length: > 0 } ids ? ids[1..] : [];

    internal sealed class Handle(RecordingRuntime runtime, string module, string options) : IJSObjectReference
    {
        public string Module { get; } = module;

        public string Options { get; private set; } = string.Equals(module, "composite.js", StringComparison.Ordinal) ? WithItemsLast(options, null) : options;

        public bool Disposed { get; private set; }

        /// <summary>Gets or sets the ids of the elements the newest options name by index.</summary>
        public string?[] References { get; set; } = [];

        /// <summary>Gets or sets the id of the element the behavior was attached to, or <see langword="null"/> for none.</summary>
        public string? Target { get; set; }

        private async ValueTask<TValue> Answer<TValue>(string identifier, object?[]? args)
        {
            await runtime.BeforeAsync(identifier);
            if (string.Equals(identifier, "update", StringComparison.Ordinal) && args is [string options, ..])
            {
                Options = KeepItems(options);
                References = ReferencesOf(args);
            }
            else if (string.Equals(identifier, "dispose", StringComparison.Ordinal))
            {
                Disposed = true;
            }

            return default!;
        }

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => runtime.CountAsync(Answer<TValue>(identifier, args));

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => runtime.CountAsync(Answer<TValue>(identifier, args));

        public ValueTask DisposeAsync()
        {
            Disposed = true;
            return ValueTask.CompletedTask;
        }

        // The composite module keeps the registrations it has when an update carries none.
        private string KeepItems(string next) =>
            string.Equals(Module, "composite.js", StringComparison.Ordinal) ? WithItemsLast(next, JsonNode.Parse(Options)!["items"]) : next;

        private static string WithItemsLast(string json, JsonNode? current)
        {
            JsonObject options = JsonNode.Parse(json)!.AsObject();
            JsonNode? items = (options["items"] ?? current)?.DeepClone();
            options.Remove("items");
            options.Add("items", items);
            return options.ToJsonString();
        }
    }
}

/// <summary>The behaviors a <see cref="RecordingRuntime"/> attached, with the newest options each one was sent.</summary>
internal sealed class RecordedBehaviors
{
    private readonly Lock gate = new();
    private readonly List<RecordingRuntime.Handle> attached = [];
    private readonly List<object> references = [];

    /// <summary>Gets the number of behaviors attached so far.</summary>
    public int Attached => Handles().Length;

    /// <summary>Gets the module of each behavior that is still attached.</summary>
    public IEnumerable<string> Live => Handles().Where(handle => !handle.Disposed).Select(handle => handle.Module);

    /// <summary>Gets the module of every live behavior on one element, in order.</summary>
    /// <param name="element">The element's id.</param>
    /// <returns>The module file names.</returns>
    public string[] On(string element) =>
        [.. Handles().Where(handle => !handle.Disposed && string.Equals(handle.Target, element, StringComparison.Ordinal)).Select(static handle => handle.Module).Order(StringComparer.Ordinal)];

    /// <summary>Gets every live behavior on one element.</summary>
    /// <param name="element">The element's id.</param>
    /// <returns>The behaviors' handles.</returns>
    public RecordingRuntime.Handle[] HandlesOn(string element) =>
        [.. Handles().Where(handle => !handle.Disposed && string.Equals(handle.Target, element, StringComparison.Ordinal))];

    /// <summary>Gets the type each .NET reference the browser was given and still holds points to.</summary>
    public IReadOnlyList<string> LiveReferences
    {
        get
        {
            // A disposed reference still points to its object, so keeping it here would keep the object.
            lock (gate)
            {
                references.RemoveAll(IsDisposed);
                return [.. references.Select(reference => reference.GetType().GenericTypeArguments[0].Name)];
            }
        }
    }

    /// <summary>Gets the objects of one type the browser can call, through the references it was given and still holds.</summary>
    /// <typeparam name="TTarget">The type.</typeparam>
    /// <returns>The objects, oldest first.</returns>
    public IReadOnlyList<TTarget> Targets<TTarget>()
        where TTarget : class
    {
        lock (gate)
        {
            references.RemoveAll(IsDisposed);
            return [.. references.OfType<DotNetObjectReference<TTarget>>().Select(static reference => reference.Value)];
        }
    }

    /// <summary>Gets the newest options of each live behavior of a module.</summary>
    /// <param name="module">The module's file name.</param>
    /// <returns>The options, as JSON.</returns>
    public IEnumerable<string> Options(string module) =>
        Handles().Where(handle => !handle.Disposed && string.Equals(handle.Module, module, StringComparison.Ordinal)).Select(handle => handle.Options);

    /// <summary>Gets the ids of the elements the newest options of some live behaviors name by index.</summary>
    /// <param name="module">The module's file name.</param>
    /// <param name="option">A part of the options' JSON.</param>
    /// <returns>The ids, for each behavior of the module whose options hold <paramref name="option"/>.</returns>
    public IEnumerable<string?[]> References(string module, string option) =>
        Handles().Where(handle => !handle.Disposed && string.Equals(handle.Module, module, StringComparison.Ordinal) && handle.Options.Contains(option, StringComparison.Ordinal)).Select(handle => handle.References);

    /// <summary>Describes every live behavior, one per line, in an order that does not depend on the order of the attaches.</summary>
    /// <returns>The module and the options of each.</returns>
    public string Describe() => string.Join('\n', Handles().Where(handle => !handle.Disposed).Select(handle => $"{handle.Module} {handle.Options}").Order(StringComparer.Ordinal));

    /// <summary>Adds a behavior the runtime attached.</summary>
    /// <param name="handle">Its handle.</param>
    public void Add(RecordingRuntime.Handle handle)
    {
        lock (gate)
        {
            attached.Add(handle);
        }
    }

    /// <summary>Records the .NET references among the arguments of a call.</summary>
    /// <param name="args">The arguments.</param>
    public void AddReferences(object?[]? args)
    {
        lock (gate)
        {
            references.AddRange((args ?? []).OfType<object>().Where(arg => arg.GetType() is { IsGenericType: true } type && type.GetGenericTypeDefinition() == typeof(DotNetObjectReference<>)));
        }
    }

    private RecordingRuntime.Handle[] Handles()
    {
        lock (gate)
        {
            return [.. attached];
        }
    }

    // A disposed reference refuses its value.
    private static bool IsDisposed(object reference)
    {
        try
        {
            return reference.GetType().GetProperty("Value")!.GetValue(reference) is null;
        }
        catch (TargetInvocationException exception) when (exception.InnerException is ObjectDisposedException)
        {
            return true;
        }
    }
}
