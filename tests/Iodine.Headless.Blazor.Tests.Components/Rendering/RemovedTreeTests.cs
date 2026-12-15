using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using Bunit;
using Iodine.Headless.Blazor.Tests.Components.Rendering.Consumers;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>
/// What a family leaves behind when its tree goes while the circuit lives on, which is every navigation of an interactive
/// page: no browser-side behavior, no .NET reference the browser could call, and no component the garbage collector cannot
/// take. The same holds when the tree goes while the browser has not answered yet, and a circuit that is gone raises nothing.
/// </summary>
[Collection(StaticContentSkipCollection.Name)]
public sealed class RemovedTreeTests
{
    private const string WarningsSwitch = "Iodine.Headless.Blazor.DevelopmentWarnings";

    // Every tree as it mounts by default, and in the state in which parts that render nothing until then attach: a Clear with a
    // value, an indicator with a mark, a field's error.
    private static readonly Dictionary<string, (string Family, (string Name, object Value)[] Parameters)> s_mounts =
        StaticContentEquivalenceTests.s_trees.Select(tree => (tree.Key, (tree.Key, tree.Value.Base)))
            .Concat(
            [
                ("Autocomplete with a value", ("Autocomplete", [("DefaultValue", "a")])),
                ("Checkbox that is checked", ("Checkbox", [("DefaultChecked", true)])),
                ("CheckboxGroup in a field with a value", ("Field+CheckboxGroup", [("Invalid", true)])),
                ("Combobox with a value", ("Combobox", [("DefaultValue", "a")])),
                ("Combobox with a value, open", ("Combobox", [("DefaultValue", "a"), ("DefaultOpen", true)])),
                ("Field that is invalid", ("Field", [("Invalid", true)])),
                ("RadioGroup with a value", ("RadioGroup", [("DefaultValue", "a")])),
                ("Select with a value, open", ("Select", [("DefaultValue", "a"), ("DefaultOpen", true)])),
                ("Switch that is checked", ("Switch", [("DefaultChecked", true)])),
                ("Tabs with a value", ("Tabs", [("DefaultValue", "a")])),
            ])
            .ToDictionary(StringComparer.Ordinal);

    public static TheoryData<string, bool> Families()
    {
        TheoryData<string, bool> data = [];
        foreach (string mount in s_mounts.Keys)
        {
            data.Add(mount, true);
            data.Add(mount, false);
        }

        return data;
    }

    public static TheoryData<string, string> HeldCalls()
    {
        TheoryData<string, string> data = [];
        foreach (string family in s_mounts.Keys)
        {
            data.Add(family, "import");
            data.Add(family, "attach");
        }

        return data;
    }

    [Theory(DisplayName = "port: a removed tree leaves no browser behavior, no .NET reference and no component behind")]
    [Trait("Requirement", "ADR16-11")]
    [MemberData(nameof(Families))]
    public async Task A_removed_tree_leaves_nothing_behind(string family, bool developmentWarnings)
    {
        AppContext.SetSwitch(WarningsSwitch, developmentWarnings);
        RecordingRuntime runtime = new();
        Instances instances = new();
        await using BunitContext context = Context(runtime, instances, new FailureLog());
        try
        {
            IRenderedComponent<RemovableTree> cut = MountAndRemove(context, family);

            await ReleasedAsync(context, cut, runtime);
            Assert.Empty(instances.Alive());
        }
        finally
        {
            AppContext.SetSwitch(WarningsSwitch, true);
        }
    }

    [Theory(DisplayName = "port: a tree removed before the browser answered leaves nothing behind once it answers")]
    [Trait("Requirement", "ADR16-11")]
    [MemberData(nameof(HeldCalls))]
    public async Task A_tree_removed_before_the_browser_answered_leaves_nothing_behind(string family, string held)
    {
        RecordingRuntime runtime = new() { Held = held };
        FailureLog log = new();
        await using BunitContext context = Context(runtime, new Instances(), log);
        IRenderedComponent<RemovableTree> cut = MountAndRemove(context, family);

        log.Failures.Clear();
        runtime.ElementsGone = true;

        await cut.InvokeAsync(runtime.Gate.SetResult);

        await ReleasedAsync(context, cut, runtime);
        Assert.Empty(log.Failures);
    }

    // The browser answers the calls of a Server circuit one after another, and the user can leave between any two of them. Each
    // position is a tree of its own: mounted, answered that many times, removed, and then answered until nothing waits. A
    // module is a request of its own, so each one also loads last, for a tree removed at once and for one whose other calls
    // were all answered: a part that disposes one behavior and waits before the next fails there.
    [Theory(DisplayName = "port: a tree removed after any one answer of the browser leaves nothing behind")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_tree_removed_after_any_one_answer_leaves_nothing_behind(bool developmentWarnings)
    {
        ConcurrentBag<string> problems = [];
        int positions = 0;
        AppContext.SetSwitch(WarningsSwitch, developmentWarnings);
        try
        {
            await Parallel.ForEachAsync(s_mounts.Keys, Xunit.TestContext.Current.CancellationToken, async (mount, _) =>
            {
                bool all = false;
                RecordingRuntime runtime = new();
                for (int answers = 0; !all; answers++)
                {
                    runtime = new RecordingRuntime { Stepwise = true };
                    all = await RemoveAfterAsync(runtime, $"after {answers} answers", answers);
                }

                foreach (string module in runtime.Imported)
                {
                    await RemoveAfterAsync(new RecordingRuntime { Stepwise = true, Slow = module }, $"at once, with {module} loading last", 0);
                    await RemoveAfterAsync(new RecordingRuntime { Stepwise = true, Slow = module }, $"while only {module} loads", int.MaxValue);
                }

                async Task<bool> RemoveAfterAsync(RecordingRuntime browser, string position, int answers)
                {
                    (string? problem, bool answeredAll) = await RemoveAsync(mount, browser, answers);
                    Interlocked.Increment(ref positions);
                    if (problem is not null)
                    {
                        problems.Add($"{mount}, removed {position}: {problem}");
                    }

                    return answeredAll;
                }
            });
        }
        finally
        {
            AppContext.SetSwitch(WarningsSwitch, true);
        }

        Assert.True(problems.IsEmpty, $"{problems.Count} of {positions} positions failed:\n{string.Join('\n', problems.Order(StringComparer.Ordinal))}");
    }

    [Theory(DisplayName = "port: a tree whose circuit is gone is removed without an error")]
    [Trait("Requirement", "ADR16-11")]
    [MemberData(nameof(Families))]
    public async Task A_tree_whose_circuit_is_gone_is_removed_without_an_error(string family, bool developmentWarnings)
    {
        AppContext.SetSwitch(WarningsSwitch, developmentWarnings);
        RecordingRuntime runtime = new();
        FailureLog log = new();
        await using BunitContext context = Context(runtime, new Instances(), log);
        try
        {
            IRenderedComponent<RemovableTree> cut = Mount(context, family);
            log.Failures.Clear();
            runtime.Disconnected = true;

            cut.Render(p => p.Add(x => x.Show, false));
            await cut.InvokeAsync(static () => { });

            Assert.Empty(runtime.Behaviors.LiveReferences);
            Assert.Empty(log.Failures);
            Assert.False(context.Renderer.UnhandledException.IsCompleted);
        }
        finally
        {
            AppContext.SetSwitch(WarningsSwitch, true);
        }
    }

    // The problem found, or null, and whether the tree had no more calls to answer before its removal.
    private static async Task<(string? Problem, bool All)> RemoveAsync(string mount, RecordingRuntime runtime, int answers)
    {
        FailureLog log = new();
        await using BunitContext context = Context(runtime, new Instances(), log);
        IRenderedComponent<RemovableTree> cut = Mount(context, mount);
        bool all = false;
        for (int answered = 0; answered < answers && !all; answered++)
        {
            all = !await AnswerNextAsync(cut, runtime);
        }

        log.Failures.Clear();
        cut.Render(p => p.Add(x => x.Show, false));
        runtime.ElementsGone = true;
        while (await AnswerNextAsync(cut, runtime))
        {
        }

        // An exception the renderer cannot route to a component ends a Server circuit.
        string? problem = context.Renderer.UnhandledException.IsCompleted ? $"unhandled: {await context.Renderer.UnhandledException}"
            : runtime.Behaviors.Live.Any() ? $"live behaviors: {string.Join(", ", runtime.Behaviors.Live)}"
            : runtime.Behaviors.LiveReferences is { Count: > 0 } references ? $"live .NET references: {string.Join(", ", references)}"
            : log.Failures.FirstOrDefault();
        return (problem, all);
    }

    // A continuation the library resumes on another thread comes back to the dispatcher a few turns later, perhaps with a call.
    private static async Task<bool> AnswerNextAsync(IRenderedComponent<RemovableTree> cut, RecordingRuntime runtime)
    {
        for (int turn = 0; turn < 12; turn++)
        {
            if (await cut.InvokeAsync(runtime.AnswerNext))
            {
                return true;
            }

            await Task.Yield();
        }

        return false;
    }

    // A removed tree renders no more, so nothing but the dispatcher's own work says when its cleanup is through. An attach that
    // was resumed releases what it made a few turns later, so the tree is released once no call is in flight and nothing is
    // live for a run of turns; what is asserted is what the last turn saw, so a leak fails at the ceiling.
    private static async Task ReleasedAsync(BunitContext context, IRenderedComponent<RemovableTree> cut, RecordingRuntime runtime)
    {
        long started = Environment.TickCount64;
        string[] live = [];
        IReadOnlyList<string> references = [];
        for (int quiet = 0; quiet < 20 && Environment.TickCount64 - started < 5_000;)
        {
            await cut.InvokeAsync(() =>
            {
                live = [.. runtime.Behaviors.Live];
                references = runtime.Behaviors.LiveReferences;
                quiet = runtime.InFlight == 0 && live.Length == 0 && references.Count == 0 ? quiet + 1 : 0;
            });
            await Task.Yield();
        }

        // An exception the renderer cannot route to a component ends a Server circuit.
        Assert.Null(context.Renderer.UnhandledException.IsCompleted ? await context.Renderer.UnhandledException : null);
        Assert.Empty(live);
        Assert.Empty(references);
    }

    private static BunitContext Context(RecordingRuntime runtime, Instances instances, FailureLog log)
    {
        BunitContext context = new();
        context.Services.AddSingleton<IJSRuntime>(runtime);
        context.Services.AddSingleton<IComponentActivator>(instances);
        context.Services.AddLogging(logging => logging.AddProvider(log));
        context.Services.AddIodineHeadlessBlazor();
        context.Renderer.SetRendererInfo(new RendererInfo("Server", isInteractive: true));
        return context;
    }

    // Not inlined: the mounted tree's components must be out of the caller's frame.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static IRenderedComponent<RemovableTree> Mount(BunitContext context, string mount)
    {
        (string family, (string Name, object Value)[] parameters) = s_mounts[mount];
        return context.Render<RemovableTree>(p => p.Add(x => x.Family, family).Add(x => x.Root, parameters.ToDictionary(pair => pair.Name, pair => pair.Value, StringComparer.Ordinal)));
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static IRenderedComponent<RemovableTree> MountAndRemove(BunitContext context, string family)
    {
        IRenderedComponent<RemovableTree> cut = Mount(context, family);
        cut.Render();
        cut.Render(p => p.Add(x => x.Show, false));
        return cut;
    }

    // Every component of the library the renderer created, weakly.
    private sealed class Instances : IComponentActivator
    {
        private readonly List<(string Name, WeakReference Instance)> created = [];

        public IComponent CreateInstance(Type componentType)
        {
            IComponent instance = (IComponent)Activator.CreateInstance(componentType)!;
            if (componentType.Assembly == typeof(Button).Assembly)
            {
                created.Add((componentType.Name, new WeakReference(instance)));
            }

            return instance;
        }

        public IEnumerable<string> Alive()
        {
            Assert.NotEmpty(created);
            for (int i = 0; i < 5 && created.Any(entry => entry.Instance.IsAlive); i++)
            {
                GC.Collect();
                GC.WaitForPendingFinalizers();
            }

            return created.Where(entry => entry.Instance.IsAlive).Select(entry => entry.Name);
        }
    }

    private sealed class FailureLog : ILoggerProvider, ILogger
    {
        public ConcurrentQueue<string> Failures { get; } = new();

        public ILogger CreateLogger(string categoryName) => this;

        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Error;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (logLevel >= LogLevel.Error)
            {
                Failures.Enqueue(formatter(state, exception) + exception);
            }
        }

        public void Dispose()
        {
        }
    }
}
