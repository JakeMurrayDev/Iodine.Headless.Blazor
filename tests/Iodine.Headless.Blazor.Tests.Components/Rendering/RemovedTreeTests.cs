using System.Collections.Concurrent;
using System.Reflection;
using System.Runtime.CompilerServices;
using Bunit;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Tests.Components.Rendering.Consumers;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;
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
    // value, an indicator with a mark, a field's error, a menu's empty message.
    private static readonly Dictionary<string, (string Family, (string Name, object Value)[] Parameters)> s_mounts =
        StaticContentEquivalenceTests.s_trees.Select(tree => (tree.Key, (tree.Key, tree.Value)))
            .Concat(
            [
                ("Checkbox that is checked", ("Checkbox", [("DefaultChecked", true)])),
                ("CheckboxGroup in a field with a value", ("Field+CheckboxGroup", [("Invalid", true)])),
                ("Combobox with a value", ("Combobox", [("DefaultValue", "a")])),
                ("Field that is invalid", ("Field", [("Invalid", true)])),
                ("Menu without items", ("Menu+Filter+Empty", [])),
                ("Switch that is checked", ("Switch", [("DefaultChecked", true)])),
            ])
            .ToDictionary(StringComparer.Ordinal);

    private static readonly RenderFragment s_anotherElement = static builder =>
    {
        builder.OpenElement(0, "section");
        builder.AddAttribute(1, "id", "another-id");
        builder.CloseElement();
    };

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

    // ADR 04 Amendments 2026-12-30, "a page that is only prerendered asks for no script": the server throws a prerendered tree away once the page is
    // written, and a script call fails there, in a task nobody awaits. No page has shown the popup, so there is no focus to give back.
    [Theory(DisplayName = "port: a tree that is only prerendered asks the page for nothing, also where it goes meanwhile")]
    [Trait("Requirement", "ADR16-11")]
    [Trait("Coverage", "release-readiness")]
    [InlineData("stays")]
    [InlineData("goes")]
    public Task A_prerendered_tree_asks_the_page_for_nothing(string change) =>
        PrerenderAsync(s_mounts.Select(static mount => (mount.Key, mount.Value.Family, Parameters(mount.Value.Parameters))), change);

    // The same amendment: a page that waits for its data, and then opens its drawer.
    [Theory(DisplayName = "port: a popup that opens or closes while its page is prerendered asks the page for nothing")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData("opens")]
    [InlineData("closes")]
    public Task A_popup_that_changes_while_prerendered_asks_the_page_for_nothing(string change) =>
        PrerenderAsync(
            s_mounts.Where(static mount => mount.Value.Parameters.Any(static pair => pair.Name is "DefaultOpen")).Select(mount =>
            {
                Dictionary<string, object> root = Parameters(mount.Value.Parameters);
                root.Remove("DefaultOpen");
                root["Open"] = change is "closes";
                return (mount.Key, mount.Value.Family, root);
            }),
            change);

    // The review of the lost answers, 2026-12-17: Blazor sends no call again after a connection that dropped, and cancels it once
    // its time limit has passed. Most parts kept the lost attach, and the parts of a popup that wait for one another never came
    // to theirs. A lost attach itself is still not sent again (`docs/_qa-notes.md`).
    [Fact(DisplayName = "port: every part whose script was lost with the connection attaches all the same")]
    [Trait("Requirement", "ADR04-import-per-runtime")]
    public async Task Every_part_attaches_after_its_script_was_lost()
    {
        ConcurrentBag<string> problems = [];
        await Parallel.ForEachAsync(s_mounts.Keys, Xunit.TestContext.Current.CancellationToken, async (mount, _) =>
        {
            string[] expected = await AttachedAsync(new RecordingRuntime());
            string[] attached = await AttachedAsync(new RecordingRuntime { Lost = "import" });
            if (!expected.SequenceEqual(attached, StringComparer.Ordinal))
            {
                problems.Add($"{mount}: {string.Join(", ", attached)} instead of {string.Join(", ", expected)}");
            }

            async Task<string[]> AttachedAsync(RecordingRuntime runtime)
            {
                await using BunitContext context = Context(runtime, new Instances(), new FailureLog());
                IRenderedComponent<RemovableTree> cut = Mount(context, mount);
                await SettleAsync(cut, runtime);

                return [.. runtime.Behaviors.Live.Order(StringComparer.Ordinal)];
            }
        });

        Assert.True(problems.IsEmpty, $"{problems.Count} trees:\n{string.Join('\n', problems.Order(StringComparer.Ordinal))}");
    }

    // An image the browser has cached reports its status from inside the attach, so the part renders its element, and is about to
    // attach that element's transition, while the answer is still on its way.
    [Fact(DisplayName = "port: an image removed between its status and the answer to its attach leaves nothing behind")]
    [Trait("Requirement", "AVA-EDGE-04")]
    public async Task An_image_removed_between_its_status_and_its_attach_leaves_nothing_behind()
    {
        RecordingRuntime runtime = new() { Held = "attach" };
        await using BunitContext context = Context(runtime, new Instances(), new FailureLog());
        IRenderedComponent<RemovableTree> cut = Mount(context, "Avatar");
        DomTwin twin = Assert.Single(runtime.Behaviors.Targets<DomTwin>());
        await cut.InvokeAsync(() => twin.OnImageStatus("""{"status":"loaded"}"""));
        Assert.NotNull(cut.Find("img"));

        cut.Render(p => p.Add(x => x.Show, false));
        runtime.ElementsGone = true;
        await cut.InvokeAsync(runtime.Gate.SetResult);

        await ReleasedAsync(context, cut, runtime);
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

    // A part whose element was replaced lets go of what it held on the old one and takes hold of the new one, with a call of
    // the browser between the two. One tree for each part: the first that holds it, an open or
    // filled one ahead of one in its first state, since more behaviors are attached there.
    [Theory(DisplayName = "port: a tree removed while a part changes its element leaves nothing behind")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData(nameof(Button.Render))]
    [InlineData("KeepMounted")]
    public async Task A_tree_removed_while_a_part_changes_its_element_leaves_nothing_behind(string parameter)
    {
        ConcurrentBag<string> problems = [];
        int positions = 0;
        await Parallel.ForEachAsync(await PartsWithAsync(parameter), Xunit.TestContext.Current.CancellationToken, async (part, _) =>
        {
            bool all = false;
            for (int answers = 0; !all; answers++)
            {
                (string? problem, all) = await RemoveAsync(part.Mount, new RecordingRuntime { Stepwise = true }, answers, part.Path, part.Given);
                Interlocked.Increment(ref positions);
                if (problem is not null)
                {
                    problems.Add($"{part.Mount}, {part.Part.Name}.{parameter}, removed after {answers} answers: {problem}");
                }
            }
        });

        Assert.True(problems.IsEmpty, $"{problems.Count} of {positions} positions failed:\n{string.Join('\n', problems.Order(StringComparer.Ordinal))}");
    }

    // A part can lose its element and stay: `Render` gives another one, or `Enabled` goes off. What waits to attach to the old
    // element then finds none. The first run answers everything before the change, which says when the last attach to an element
    // the change takes was sent: no later position can fail. `Enabled`, which takes the id too, goes through the first alone.
    [Theory(DisplayName = "port: a part that loses its element after any one answer of the browser raises nothing")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData(nameof(Button.Render), true)]
    [InlineData(nameof(Button.Enabled), false)]
    public async Task A_part_that_loses_its_element_after_any_one_answer_raises_nothing(string parameter, bool everyPosition)
    {
        ConcurrentBag<string> problems = [];
        int positions = 0;
        await Parallel.ForEachAsync(await PartsWithAsync(parameter), Xunit.TestContext.Current.CancellationToken, async (part, _) =>
        {
            int last = await LoseElementAsync(int.MaxValue);
            for (int answers = 0; answers <= (everyPosition ? last : 0); answers++)
            {
                await LoseElementAsync(answers);
            }

            async Task<int> LoseElementAsync(int answers)
            {
                RecordingRuntime runtime = new() { Stepwise = true };
                Instances instances = new();
                FailureLog log = new();
                await using BunitContext context = Context(runtime, instances, log);
                IRenderedComponent<RemovableTree> cut = Mount(context, part.Mount);
                log.Failures.Clear();
                for (int answered = 0; answered < answers && await AnswerNextAsync(cut, runtime); answered++)
                {
                }

                HashSet<string> gone = instances.Elements();
                cut.Render(p => p.Add(x => x.Path, part.Path).Add(x => x.Given, part.Given));
                gone.ExceptWith(instances.Elements());
                runtime.Removed = gone;
                while (await AnswerNextAsync(cut, runtime))
                {
                }

                Interlocked.Increment(ref positions);
                string? problem = context.Renderer.UnhandledException.IsCompleted ? $"unhandled: {await context.Renderer.UnhandledException}" : log.Failures.FirstOrDefault();
                if (problem is not null)
                {
                    problems.Add($"{part.Mount}, {part.Part.Name}.{parameter}, after {answers} answers: {problem}");
                }

                // The context waits for the disposals, which wait for the browser.
                runtime.Stepwise = false;
                return gone.Max(id => (int?)runtime.AttachSentAfter.GetValueOrDefault(id, -1)) ?? -1;
            }
        });

        Assert.True(problems.IsEmpty, $"{problems.Count} of {positions} positions failed:\n{string.Join('\n', problems.Order(StringComparer.Ordinal))}");
    }

    // A part can also go alone, while the portal and the root it waits for live on.
    [Theory(DisplayName = "port: a part removed alone before the browser answered leaves nothing behind once it answers")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData("import")]
    [InlineData("attach")]
    public async Task A_part_removed_alone_before_the_browser_answered_leaves_nothing_behind(string held)
    {
        ConcurrentBag<string> problems = [];
        await Parallel.ForEachAsync(await PartsAsync(), Xunit.TestContext.Current.CancellationToken, async (part, _) =>
        {
            RecordingRuntime runtime = new() { Held = held };
            Instances instances = new();
            FailureLog log = new();
            await using BunitContext context = Context(runtime, instances, log);
            IRenderedComponent<RemovableTree> cut = Mount(context, part.Mount);
            cut.Render();
            HashSet<string> gone = instances.Elements();
            cut.Render(p => p.Add(x => x.Path, part.Path).Add(x => x.Takes, true));
            gone.ExceptWith(instances.Elements());
            runtime.Removed = gone;

            // A field of two inputs that lost one says so.
            log.Failures.Clear();
            await cut.InvokeAsync(runtime.Gate.SetResult);
            await SettleAsync(cut, runtime);
            string? problem = await ProblemAfterRemovalAsync(context, cut, runtime, log);
            if (problem is not null)
            {
                problems.Add($"{part.Mount}, {part.Part.Name}: {problem}");
            }
        });

        Assert.True(problems.IsEmpty, string.Join('\n', problems.Order(StringComparer.Ordinal)));
    }

    // A button's behavior works on one element. `Render` can give the part another one, and `Enabled` takes it and gives a new one
    // back: after the behavior was attached, or while its attach waits, which then finds no element.
    // The review of the circuit fixes, 2026-12-16: the title above renders elements with a reference. A part whose element
    // `RenderFunction` renders attaches by id, and the module names that id when the element has gone.
    [Theory(DisplayName = "port: a part that attaches by id and loses its element before the browser answered raises nothing")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData(nameof(Button.Enabled), "import")]
    [InlineData(nameof(Button.Enabled), "attach")]
    [InlineData(nameof(Button.Render), "import")]
    [InlineData(nameof(Button.Render), "attach")]
    public async Task A_part_that_attaches_by_id_and_loses_its_element_raises_nothing(string change, string held)
    {
        ConcurrentBag<string> problems = [];
        int lost = 0;
        await Parallel.ForEachAsync(await PartsWithAsync(nameof(Button.RenderFunction)), Xunit.TestContext.Current.CancellationToken, async (part, _) =>
        {
            Dictionary<string, object?> given = new(part.Given, StringComparer.Ordinal);
            if (change is nameof(Button.Enabled))
            {
                if (part.Part.GetProperty(change) is null)
                {
                    return;
                }

                given[change] = false;
            }
            else
            {
                given[nameof(Button.RenderFunction)] = null;
                given[nameof(Button.Render)] = s_anotherElement;
            }

            RecordingRuntime runtime = new() { Held = held };
            FailureLog log = new();
            await using BunitContext context = Context(runtime, new Instances(), log);
            (string family, (string Name, object Value)[] parameters) = s_mounts[part.Mount];
            IRenderedComponent<RemovableTree> cut = context.Render<RemovableTree>(p => p
                .Add(x => x.Family, family)
                .Add(x => x.Root, parameters.ToDictionary(static pair => pair.Name, static pair => pair.Value, StringComparer.Ordinal))
                .Add(x => x.Path, part.Path)
                .Add(x => x.Given, part.Given));
            cut.Render();
            await SettleAsync(cut, runtime, held: true);
            log.Failures.Clear();
            HashSet<string> gone = Ids(cut);
            cut.Render(p => p.Add(x => x.Given, given));
            gone.ExceptWith(Ids(cut));
            runtime.Removed = gone;
            if (gone.Count > 0)
            {
                Interlocked.Increment(ref lost);
            }

            await cut.InvokeAsync(runtime.Gate.SetResult);
            await SettleAsync(cut, runtime);
            string? problem = context.Renderer.UnhandledException.IsCompleted ? $"unhandled: {(await context.Renderer.UnhandledException).Message}" : log.Failures.FirstOrDefault();
            if (problem is not null)
            {
                problems.Add($"{part.Mount}, {part.Part.Name}: {problem}");
            }
        });

        Assert.True(lost > 0 && problems.IsEmpty, $"{lost} parts lost their id, {problems.Count} failed:\n{string.Join('\n', problems.Order(StringComparer.Ordinal))}");

        static HashSet<string> Ids(IRenderedComponent<RemovableTree> cut) =>
            [.. cut.FindAll("[id]").Select(static element => element.Id!)];
    }

    [Theory(DisplayName = "port: the behavior of every button follows the part to a new element")]
    [Trait("Requirement", "ADR04-REATTACH")]
    [InlineData(nameof(Button.Render), false)]
    [InlineData(nameof(Button.Render), true)]
    [InlineData(nameof(Button.Enabled), false)]
    [InlineData(nameof(Button.Enabled), true)]
    public async Task The_behavior_of_every_button_follows_the_part_to_a_new_element(string parameter, bool attaching)
    {
        ConcurrentBag<string> problems = [];
        int buttons = 0;
        await Parallel.ForEachAsync(await PartsWithAsync(parameter), Xunit.TestContext.Current.CancellationToken, async (part, _) =>
        {
            if (!await ChangeAsync(false))
            {
                return;
            }

            Interlocked.Increment(ref buttons);
            if (attaching)
            {
                await ChangeAsync(true);
            }

            // Whether the part has a button's behavior before the change.
            async Task<bool> ChangeAsync(bool held)
            {
                RecordingRuntime runtime = new() { Held = held ? "attach" : null };
                Instances instances = new();
                await using BunitContext context = Context(runtime, instances, new FailureLog());
                IRenderedComponent<RemovableTree> cut = Mount(context, part.Mount);
                cut.Render();
                await SettleAsync(cut, runtime, held);
                HashSet<string> gone = instances.Elements();
                string[] before = [.. ElementsOf(cut, part.Part).Where(HasBehavior)];
                cut.Render(p => p.Add(x => x.Path, part.Path).Add(x => x.Given, part.Given));
                gone.ExceptWith(instances.Elements());
                if (!held && !before.Any(gone.Contains))
                {
                    return false;
                }

                runtime.Removed = gone;
                if (held)
                {
                    await cut.InvokeAsync(runtime.Gate.SetResult);
                }

                await SettleAsync(cut, runtime);
                if (parameter is nameof(Button.Enabled))
                {
                    cut.Render(p => p.Add(x => x.Given, new Dictionary<string, object?>(StringComparer.Ordinal) { [parameter] = true }));
                    await SettleAsync(cut, runtime);
                }

                string[] elements = [.. ElementsOf(cut, part.Part)];
                if (elements.Length == 0 || !elements.All(HasBehavior))
                {
                    problems.Add($"{part.Mount}, {part.Part.Name}.{parameter}{(held ? ", while it attaches" : string.Empty)}: no behavior on the new element");
                }

                if (gone.Any(HasBehavior))
                {
                    problems.Add($"{part.Mount}, {part.Part.Name}.{parameter}{(held ? ", while it attaches" : string.Empty)}: a behavior on the old element");
                }

                return true;

                bool HasBehavior(string element) => runtime.Behaviors.On(element).Contains("button.js");
            }
        });

        Assert.True(buttons > 0 && problems.IsEmpty, $"{buttons} buttons, {problems.Count} problems:\n{string.Join('\n', problems.Order(StringComparer.Ordinal))}");

        static IEnumerable<string> ElementsOf(IRenderedComponent<RemovableTree> cut, Type part) =>
            cut.FindComponents<IComponent>().Where(component => component.Instance.GetType() == part)
                .Select(static component => component.Instance.GetType().GetProperty("Element")!.GetValue(component.Instance) is ElementReference element ? element.Id : string.Empty);
    }

    // Issue 553: not only a button's behavior is on the element. List navigation, animations, hover and typed input are too, and
    // they stayed on the old element. What the new element gets is what a part mounted with it gets, in the same tree.
    [Theory(DisplayName = "port: every behavior on a part's element follows the part to a new element")]
    [Trait("Requirement", "ADR04-element-change")]
    [InlineData(nameof(Button.Render), false)]
    [InlineData(nameof(Button.Render), true)]
    [InlineData(nameof(Button.Enabled), false)]
    [InlineData(nameof(Button.Enabled), true)]
    public async Task Every_behavior_on_a_part_s_element_follows_the_part_to_a_new_element(string parameter, bool attaching)
    {
        ConcurrentBag<string> problems = [];
        int parts = 0;
        await Parallel.ForEachAsync(await PartsWithAsync(parameter), Xunit.TestContext.Current.CancellationToken, async (part, _) =>
        {
            string[] expected = parameter is nameof(Button.Enabled) ? await MountedAsync(given: null) : await MountedAsync(part.Given);
            if (!await ChangeAsync(held: false, expected))
            {
                return;
            }

            Interlocked.Increment(ref parts);
            if (attaching)
            {
                await ChangeAsync(held: true, expected);
            }

            // The behaviors on the elements of the part's type, in a tree mounted with the parameter as given.
            async Task<string[]> MountedAsync(IReadOnlyDictionary<string, object?>? given)
            {
                RecordingRuntime runtime = new();
                await using BunitContext context = Context(runtime, new Instances(), new FailureLog());
                IRenderedComponent<RemovableTree> cut = Mount(context, part.Mount, part.Path, given);
                cut.Render();
                await SettleAsync(cut, runtime);
                return [.. ElementsOf(cut, part.Part).SelectMany(runtime.Behaviors.On).Order(StringComparer.Ordinal)];
            }

            // Whether the part had a behavior on its element before the change.
            async Task<bool> ChangeAsync(bool held, string[] expected)
            {
                RecordingRuntime runtime = new() { Held = held ? "attach" : null };
                Instances instances = new();
                await using BunitContext context = Context(runtime, instances, new FailureLog());
                IRenderedComponent<RemovableTree> cut = Mount(context, part.Mount);
                cut.Render();
                await SettleAsync(cut, runtime, held);
                HashSet<string> gone = instances.Elements();
                string[] before = [.. ElementsOf(cut, part.Part).SelectMany(runtime.Behaviors.On)];
                if (!held && before.Length == 0)
                {
                    return false;
                }

                cut.Render(p => p.Add(x => x.Path, part.Path).Add(x => x.Given, part.Given));
                gone.ExceptWith(instances.Elements());
                runtime.Removed = gone;
                if (held)
                {
                    await cut.InvokeAsync(runtime.Gate.SetResult);
                }

                await SettleAsync(cut, runtime);
                if (parameter is nameof(Button.Enabled))
                {
                    cut.Render(p => p.Add(x => x.Given, new Dictionary<string, object?>(StringComparer.Ordinal) { [parameter] = true }));
                    await SettleAsync(cut, runtime);
                }

                string where = $"{part.Mount}, {part.Part.Name}.{parameter}{(held ? ", while it attaches" : string.Empty)}";
                string[] after = [.. ElementsOf(cut, part.Part).SelectMany(runtime.Behaviors.On).Order(StringComparer.Ordinal)];
                if (!after.SequenceEqual(expected, StringComparer.Ordinal))
                {
                    problems.Add($"{where}: [{string.Join(", ", after)}] on the new element, [{string.Join(", ", expected)}] on one mounted with it");
                }

                if (gone.SelectMany(runtime.Behaviors.On).ToArray() is { Length: > 0 } left)
                {
                    problems.Add($"{where}: [{string.Join(", ", left)}] on the old element");
                }

                return true;
            }
        });

        Assert.True(parts > 0 && problems.IsEmpty, $"{parts} parts, {problems.Count} problems:\n{string.Join('\n', problems.Order(StringComparer.Ordinal))}");

        static IEnumerable<string> ElementsOf(IRenderedComponent<RemovableTree> cut, Type part) =>
            cut.FindComponents<IComponent>().Where(component => component.Instance.GetType() == part)
                .Select(static component => component.Instance.GetType().GetProperty("Element")!.GetValue(component.Instance) is ElementReference element ? element.Id : string.Empty);
    }

    // Issue 553: a part whose `RenderFunction` renders its element is attached by the id, which the new element keeps. The old
    // element's behaviors end, and the new one gets what a part mounted with it gets.
    [Fact(DisplayName = "port: every behavior of a part whose RenderFunction renders another element with the same id follows it")]
    [Trait("Requirement", "ADR04-element-change")]
    public async Task Every_behavior_of_a_part_whose_render_function_renders_another_element_follows_it()
    {
        ConcurrentBag<string> problems = [];
        int parts = 0;
        await Parallel.ForEachAsync(await PartsWithAsync(nameof(Button.RenderFunction)), Xunit.TestContext.Current.CancellationToken, async (part, _) =>
        {
            // A `section`, then an `article`, each with the attributes the part gives it.
            object?[] values = ParameterPool.ValuesOf(part.Part.GetProperty(nameof(Button.RenderFunction))!, null)!;
            Dictionary<string, object?> first = new(StringComparer.Ordinal) { [nameof(Button.RenderFunction)] = values[0] };
            Dictionary<string, object?> second = new(StringComparer.Ordinal) { [nameof(Button.RenderFunction)] = values[1] };
            string[] expected = await MountedAsync(second);
            RecordingRuntime runtime = new();
            await using BunitContext context = Context(runtime, new Instances(), new FailureLog());
            IRenderedComponent<RemovableTree> cut = Mount(context, part.Mount, part.Path, first);
            cut.Render();
            await SettleAsync(cut, runtime);
            string[] ids = [.. cut.FindAll("section[id]").Select(static element => element.Id!)];
            RecordingRuntime.Handle[] before = [.. ids.SelectMany(runtime.Behaviors.HandlesOn)];
            if (before.Length == 0)
            {
                return;
            }

            Interlocked.Increment(ref parts);
            cut.Render(p => p.Add(x => x.Given, second));
            await SettleAsync(cut, runtime);
            string[] moved = [.. cut.FindAll("article[id]").Select(static element => element.Id!)];
            string[] after = [.. moved.SelectMany(runtime.Behaviors.On).Order(StringComparer.Ordinal)];
            if (!after.SequenceEqual(expected, StringComparer.Ordinal))
            {
                problems.Add($"{part.Mount}, {part.Part.Name}: [{string.Join(", ", after)}] on the new element, [{string.Join(", ", expected)}] on one mounted with it");
            }

            if (before.Where(static handle => !handle.Disposed).Select(static handle => handle.Module).ToArray() is { Length: > 0 } left)
            {
                problems.Add($"{part.Mount}, {part.Part.Name}: [{string.Join(", ", left)}] on the old element");
            }

            async Task<string[]> MountedAsync(IReadOnlyDictionary<string, object?> given)
            {
                RecordingRuntime fresh = new();
                await using BunitContext mounted = Context(fresh, new Instances(), new FailureLog());
                IRenderedComponent<RemovableTree> tree = Mount(mounted, part.Mount, part.Path, given);
                tree.Render();
                await SettleAsync(tree, fresh);
                return [.. tree.FindAll("article[id]").Select(static element => element.Id!).SelectMany(fresh.Behaviors.On).Order(StringComparer.Ordinal)];
            }
        });

        Assert.True(parts > 0 && problems.IsEmpty, $"{parts} parts, {problems.Count} problems:\n{string.Join('\n', problems.Order(StringComparer.Ordinal))}");
    }

    // The complete run of 2026-12-23, a fault of the issue 553 fix: a callback that renders nothing (a collapsible's panel that
    // its page takes out as it closes) counted as another element. The handles moved to an element that was not there, and the
    // module, which reports the end of a close it has nothing to animate for, never reported it.
    [Fact(DisplayName = "port: the behaviors of a part whose RenderFunction renders nothing stay as they are, and follow the next element it renders")]
    [Trait("Requirement", "ADR04-element-change")]
    public async Task The_behaviors_of_a_part_whose_render_function_renders_nothing_stay_and_follow_the_next_element()
    {
        ConcurrentBag<string> problems = [];
        int parts = 0;
        await Parallel.ForEachAsync(await PartsWithAsync(nameof(Button.RenderFunction)), Xunit.TestContext.Current.CancellationToken, async (part, _) =>
        {
            Type callback = part.Part.GetProperty(nameof(Button.RenderFunction))!.PropertyType;
            object?[] values = ParameterPool.ValuesOf(part.Part.GetProperty(nameof(Button.RenderFunction))!, null)!;
            Dictionary<string, object?> first = new(StringComparer.Ordinal) { [nameof(Button.RenderFunction)] = values[0] };
            Dictionary<string, object?> nothing = new(StringComparer.Ordinal) { [nameof(Button.RenderFunction)] = RendersNothing(callback) };
            Dictionary<string, object?> second = new(StringComparer.Ordinal) { [nameof(Button.RenderFunction)] = values[1] };
            RecordingRuntime runtime = new();
            await using BunitContext context = Context(runtime, new Instances(), new FailureLog());
            IRenderedComponent<RemovableTree> cut = Mount(context, part.Mount, part.Path, first);
            cut.Render();
            await SettleAsync(cut, runtime);
            string[] ids = [.. cut.FindAll("section[id]").Select(static element => element.Id!)];
            RecordingRuntime.Handle[] before = [.. ids.SelectMany(runtime.Behaviors.HandlesOn)];
            if (before.Length == 0)
            {
                return;
            }

            Interlocked.Increment(ref parts);
            cut.Render(p => p.Add(x => x.Given, nothing));
            await SettleAsync(cut, runtime);
            RecordingRuntime.Handle[] without = [.. ids.SelectMany(runtime.Behaviors.HandlesOn)];
            // The probe of an avatar's image is on its root's element and leaves with the image, which the root's content holds.
            if (part.Part != typeof(AvatarRoot) && (!without.SequenceEqual(before) || Array.Exists(before, static handle => handle.Disposed)))
            {
                problems.Add($"{part.Mount}, {part.Part.Name}: [{string.Join(", ", without.Select(static handle => handle.Module))}] while it renders nothing, [{string.Join(", ", before.Select(static handle => $"{handle.Module}{(handle.Disposed ? " (released)" : string.Empty)}"))}] before");
            }

            cut.Render(p => p.Add(x => x.Given, second));
            await SettleAsync(cut, runtime);
            RecordingRuntime.Handle[] after = [.. cut.FindAll("article[id]").Select(static element => element.Id!).SelectMany(runtime.Behaviors.HandlesOn)];
            if (Array.Exists(before, handle => !handle.Disposed) || after.Length < before.Length)
            {
                problems.Add($"{part.Mount}, {part.Part.Name}: [{string.Join(", ", after.Select(static handle => handle.Module))}] on the next element, [{string.Join(", ", before.Where(static handle => !handle.Disposed).Select(static handle => handle.Module))}] still on the first");
            }
        });

        Assert.True(parts > 0 && problems.IsEmpty, $"{parts} parts, {problems.Count} problems:\n{string.Join('\n', problems.Order(StringComparer.Ordinal))}");

        // A `RenderFragment<RenderProps<TState>>` of the part's state that adds no frame.
        static Delegate RendersNothing(Type callback) =>
            typeof(RemovedTreeTests).GetMethod(nameof(NoElement), BindingFlags.NonPublic | BindingFlags.Static)!
                .MakeGenericMethod(callback.GetGenericArguments()[0]).CreateDelegate(callback);
    }

    private static RenderFragment NoElement<TProps>(TProps props) => static _ => { };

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

    // Each part once, in the first tree that holds it inside another component: first the states made for a part that renders
    // nothing until then, then the open and filled trees.
    private static async Task<List<(string Mount, string Path, Type Part)>> PartsAsync()
    {
        Dictionary<Type, (string Mount, string Path, Type Part)> parts = [];
        foreach ((string mount, (string family, _)) in s_mounts.OrderBy(static mount => StaticContentEquivalenceTests.s_trees.ContainsKey(mount.Key)).ThenBy(static mount => mount.Value.Parameters.Length is 0))
        {
            foreach ((string path, (Type part, _)) in await StaticContentEquivalenceTests.PartsAsync(family))
            {
                if (path.Contains('.', StringComparison.Ordinal))
                {
                    parts.TryAdd(part, (mount, path, part));
                }
            }
        }

        return [.. parts.Values];
    }

    // Each part that has the parameter, once, with the tree that holds it, its place there and a value it does not have yet.
    private static async Task<List<(string Mount, string Path, Type Part, IReadOnlyDictionary<string, object?> Given)>> PartsWithAsync(string parameter)
    {
        Dictionary<string, (string Mount, string Path, Type Part, IReadOnlyDictionary<string, object?> Given)> parts = new(StringComparer.Ordinal);
        foreach ((string mount, (string family, _)) in s_mounts.OrderBy(static mount => mount.Value.Parameters.Length is 0))
        {
            foreach ((string path, (Type part, IReadOnlyDictionary<string, object?> given)) in await StaticContentEquivalenceTests.PartsAsync(family))
            {
                if (part.GetProperty(parameter) is { } property && !given.ContainsKey(parameter))
                {
                    object? current = property.GetValue(Activator.CreateInstance(part));
                    object? other = ParameterPool.ValuesOf(property, null)!.First(value => !Equals(value, current));
                    parts.TryAdd(part.Name, (mount, path, part, new Dictionary<string, object?>(StringComparer.Ordinal) { [parameter] = other }));
                }
            }
        }

        return [.. parts.Values];
    }

    // The buffers a render uses are pooled for its thread. Nothing renders after the removal, so a frame left in one would keep
    // the handler, and with it the component.
    [Fact(DisplayName = "port: a removed part leaves nothing that keeps the component whose handler its `Render` content holds")]
    [Trait("Requirement", "ADR16-11")]
    public async Task A_removed_part_does_not_keep_the_component_of_its_render_content()
    {
        Instances instances = new() { Counts = static type => type == typeof(SubstitutedPart) };
        await using BunitContext context = Context(new RecordingRuntime(), instances, new FailureLog());
        IRenderedComponent<Removable> cut = context.Render<Removable>(p => p.AddChildContent<SubstitutedPart>());
        cut.Render(p => p.Add(x => x.Show, false));

        // A renderer keeps the last tree of a component until its next render.
        cut.Render();

        Assert.Empty(instances.Alive());
    }

    [Fact(DisplayName = "port: a list part and a value part removed from a root that stays leave nothing that keeps them")]
    [Trait("Requirement", "ADR16-11")]
    [Trait("Coverage", "release-readiness")]
    public async Task Parts_removed_from_a_root_that_stays_are_not_kept()
    {
        string[] readers = [nameof(ComboboxList<string>), nameof(ComboboxValue<string>), nameof(SelectValue<string>)];
        Instances instances = new() { Counts = type => readers.Contains(type.Name.Split('`')[0], StringComparer.Ordinal) };
        await using BunitContext context = Context(new RecordingRuntime(), instances, new FailureLog());
        IRenderedComponent<RemovableReader> cut = context.Render<RemovableReader>();
        cut.Render(p => p.Add(x => x.Show, false));

        // A renderer keeps the last tree of a component until its next render.
        cut.Render();

        Assert.Empty(instances.Alive());
    }

    // The problem found, or null, and whether the tree had no more calls to answer before its removal.
    private static async Task<(string? Problem, bool All)> RemoveAsync(string mount, RecordingRuntime runtime, int answers, string? path = null, IReadOnlyDictionary<string, object?>? given = null)
    {
        FailureLog log = new();
        await using BunitContext context = Context(runtime, new Instances(), log);
        IRenderedComponent<RemovableTree> cut = Mount(context, mount);
        if (given is not null)
        {
            while (await AnswerNextAsync(cut, runtime))
            {
            }

            log.Failures.Clear();
            cut.Render(p => p.Add(x => x.Path, path).Add(x => x.Given, given));
        }

        bool all = false;
        for (int answered = 0; answered < answers && !all; answered++)
        {
            all = !await AnswerNextAsync(cut, runtime);
        }

        log.Failures.Clear();
        return (await ProblemAfterRemovalAsync(context, cut, runtime, log), all);
    }

    // Takes the whole tree away, lets the browser answer everything, and says what is wrong then.
    private static async Task<string?> ProblemAfterRemovalAsync(BunitContext context, IRenderedComponent<RemovableTree> cut, RecordingRuntime runtime, FailureLog log)
    {
        cut.Render(p => p.Add(x => x.Show, false));
        runtime.ElementsGone = true;
        while (await AnswerNextAsync(cut, runtime))
        {
        }

        // An exception the renderer cannot route to a component ends a Server circuit.
        return context.Renderer.UnhandledException.IsCompleted ? $"unhandled: {await context.Renderer.UnhandledException}"
            : runtime.Behaviors.Live.Any() ? $"live behaviors: {string.Join(", ", runtime.Behaviors.Live)}"
            : runtime.Behaviors.LiveReferences is { Count: > 0 } references ? $"live .NET references: {string.Join(", ", references)}"
            : runtime.AttachedAfterRemoval.IsEmpty ? log.Failures.FirstOrDefault()
            : $"attached after the removal: {string.Join(", ", runtime.AttachedAfterRemoval)}";
    }

    // Waits until no call is in flight for a run of turns; a call that never ends shows in what is asserted next.
    private static async Task SettleAsync(IRenderedComponent<RemovableTree> cut, RecordingRuntime runtime, bool held = false)
    {
        for (int turn = 0, quiet = 0; quiet < 12 && turn < 10_000; turn++)
        {
            quiet = held || runtime.InFlight == 0 ? quiet + 1 : 0;
            await cut.InvokeAsync(static () => { });
            await Task.Yield();
        }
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

    private static Dictionary<string, object> Parameters((string Name, object Value)[] parameters) =>
        parameters.ToDictionary(static pair => pair.Name, static pair => pair.Value, StringComparer.Ordinal);

    private static async Task PrerenderAsync(IEnumerable<(string Mount, string Family, Dictionary<string, object> Root)> trees, string change)
    {
        ConcurrentBag<string> problems = [];
        await Parallel.ForEachAsync(trees, Xunit.TestContext.Current.CancellationToken, async (tree, _) =>
        {
            PrerenderRuntime runtime = new();
            await using ServiceProvider services = new ServiceCollection().AddLogging().AddSingleton<IJSRuntime>(runtime).AddIodineHeadlessBlazor().BuildServiceProvider();
            await using (HtmlRenderer renderer = new(services, services.GetRequiredService<ILoggerFactory>()))
            {
                await renderer.Dispatcher.InvokeAsync(() => renderer.RenderComponentAsync<PrerenderedTree>(ParameterView.FromDictionary(new Dictionary<string, object?>(StringComparer.Ordinal)
                {
                    [nameof(PrerenderedTree.Family)] = tree.Family,
                    [nameof(PrerenderedTree.Root)] = tree.Root,
                    [nameof(PrerenderedTree.Change)] = change,
                })));
            }

            if (!runtime.Calls.IsEmpty)
            {
                problems.Add($"{tree.Mount}: {string.Join(", ", runtime.Calls)}");
            }
        });

        Assert.True(problems.IsEmpty, $"{problems.Count} trees:\n{string.Join('\n', problems.Order(StringComparer.Ordinal))}");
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

    // A tree whose part at the path is mounted with the parameters as given.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static IRenderedComponent<RemovableTree> Mount(BunitContext context, string mount, string path, IReadOnlyDictionary<string, object?>? given)
    {
        (string family, (string Name, object Value)[] parameters) = s_mounts[mount];
        return context.Render<RemovableTree>(p => p
            .Add(x => x.Family, family)
            .Add(x => x.Root, parameters.ToDictionary(static pair => pair.Name, static pair => pair.Value, StringComparer.Ordinal))
            .Add(x => x.Path, given is null ? null : path)
            .Add(x => x.Given, given));
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static IRenderedComponent<RemovableTree> MountAndRemove(BunitContext context, string family)
    {
        IRenderedComponent<RemovableTree> cut = Mount(context, family);
        cut.Render();
        cut.Render(p => p.Add(x => x.Show, false));
        return cut;
    }

    // The components of the library, or the ones a test names, that the renderer created, weakly.
    private sealed class Instances : IComponentActivator
    {
        private readonly List<(string Name, WeakReference Instance)> created = [];

        public Func<Type, bool> Counts { get; init; } = static type => type.Assembly == typeof(Button).Assembly;

        public IComponent CreateInstance(Type componentType)
        {
            IComponent instance = (IComponent)Activator.CreateInstance(componentType)!;
            if (Counts(componentType))
            {
                created.Add((componentType.Name, new WeakReference(instance)));
            }

            return instance;
        }

        // The ids of the elements the parts have now.
        public HashSet<string> Elements() =>
            [.. created.Select(static entry => entry.Instance.Target is { } part && part.GetType().GetProperty("Element")?.GetValue(part) is ElementReference element ? element.Id : null).OfType<string>()];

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

    // A page that waits once while it is prerendered, and then opens or closes its popup, or takes the tree away.
    private sealed class PrerenderedTree : ComponentBase
    {
        private bool waited;

        [Parameter]
        public string Family { get; set; } = string.Empty;

        [Parameter]
        public Dictionary<string, object> Root { get; set; } = [];

        [Parameter]
        public string Change { get; set; } = string.Empty;

        protected override async Task OnInitializedAsync()
        {
            await Task.Yield();
            waited = true;
        }

        protected override void BuildRenderTree(RenderTreeBuilder builder)
        {
            if (waited && Change is "goes")
            {
                return;
            }

            builder.OpenComponent<RemovableTree>(0);
            builder.AddComponentParameter(1, nameof(RemovableTree.Family), Family);
            builder.AddComponentParameter(2, nameof(RemovableTree.Root), waited && Change is ("opens" or "closes") ? new Dictionary<string, object>(Root, StringComparer.Ordinal) { ["Open"] = Change is "opens" } : Root);
            builder.CloseComponent();
        }
    }

    // What the server gives a component it prerenders: every call throws.
#pragma warning disable BL0016
    private sealed class PrerenderRuntime : IJSRuntime
    {
        public ConcurrentQueue<string> Calls { get; } = new();

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            Calls.Enqueue($"{identifier} {args?.FirstOrDefault()}");
            throw new InvalidOperationException("JavaScript interop calls cannot be issued at this time.");
        }
    }
#pragma warning restore BL0016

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
