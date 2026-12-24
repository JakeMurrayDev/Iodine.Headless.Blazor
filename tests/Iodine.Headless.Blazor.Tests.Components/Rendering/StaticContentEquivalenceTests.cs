using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using Bunit;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Tests.Components.Rendering.Consumers;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>
/// ADR 16 rule 11, as a difference: a skipped render must not be observable when the skipped content reads no outside data.
/// Each title renders a family's tree whose content captures nothing, gives one part another value of one parameter and then
/// the first one back, once with the static-content skip and once without it. The markup and the options each live
/// browser-side behavior holds must be the same: a part below a skipped one learns of the change from its context or store, or
/// the two differ. Every parameter of every part is taken, so a new part or parameter is covered when it is added, and one the
/// test has no values for fails it.
/// </summary>
[Collection(StaticContentSkipCollection.Name)]
public sealed partial class StaticContentEquivalenceTests
{
    private const string SkipSwitch = "Iodine.Headless.Blazor.SkipStaticContentRenders";
    private const string WarningsSwitch = "Iodine.Headless.Blazor.DevelopmentWarnings";
    private const string Threw = "threw";

    private static readonly string[] s_a = ["a"];
    private static readonly string[] s_ab = ["a", "b"];
    private static readonly double[] s_range = [10d, 30d];
    private static readonly Dictionary<string, object?> s_unmatched = new(StringComparer.Ordinal) { ["class"] = "a", ["data-x"] = "a", ["style"] = "color:red" };
    private static readonly Dictionary<string, object?> s_withdrawn = new(StringComparer.Ordinal) { ["class"] = null, ["data-x"] = null, ["style"] = null };

    internal static readonly Dictionary<string, (string Name, object Value)[]> s_trees = new(StringComparer.Ordinal)
    {
        ["Accordion"] = [("DefaultValue", s_a)],
        ["AlertDialog"] = [("DefaultOpen", true)],
        ["Autocomplete"] = [("DefaultOpen", true)],
        ["Autocomplete+Items"] = [("DefaultOpen", true), ("Items", s_ab)],
        ["Avatar"] = [],
        ["Button"] = [],
        ["Checkbox"] = [],
        ["CheckboxGroup"] = [("DefaultValue", s_a), ("AllValues", s_ab)],
        ["Collapsible"] = [("DefaultOpen", true)],
        ["Combobox"] = [("DefaultOpen", true), ("DefaultValue", "a")],
        ["Combobox+Chips"] = [("Multiple", true), ("DefaultValues", s_ab)],
        ["Combobox+Items"] = [("DefaultOpen", true), ("Items", s_ab)],
        ["ContextMenu"] = [("DefaultOpen", true)],
        ["Csp"] = [],
        ["Dialog"] = [("DefaultOpen", true)],
        ["Direction"] = [],
        ["Drawer"] = [("DefaultOpen", true)],
        ["Drawer+Provider"] = [],
        ["Field"] = [],
        ["Field+Checkbox"] = [],
        ["Field+CheckboxGroup"] = [],
        ["Field+Combobox"] = [],
        ["Field+NumberField"] = [],
        ["Field+OtpField"] = [],
        ["Field+RadioGroup"] = [],
        ["Field+Select"] = [],
        ["Field+Slider"] = [],
        ["Field+Switch"] = [],
        ["Fieldset"] = [],
        ["Form"] = [],
        ["Input"] = [],
        ["Menu"] = [("DefaultOpen", true)],
        ["Menu+Filter"] = [("DefaultValue", "zz")],
        ["Menubar"] = [],
        ["Meter"] = [("Value", 20d)],
        ["NavigationMenu"] = [("DefaultValue", "a")],
        ["NumberField"] = [],
        ["OtpField"] = [("Length", 2)],
        ["Payloads"] = [],
        ["Popover"] = [("DefaultOpen", true)],
        ["PreviewCard"] = [("DefaultOpen", true)],
        ["Progress"] = [("Value", 20d)],
        ["RadioGroup"] = [("DefaultValue", "a")],
        ["RenderElement"] = [("State", new EmptyState())],
        ["Scope"] = [("Prefix", "p")],
        ["ScrollArea"] = [],
        ["Select"] = [("DefaultOpen", true), ("DefaultValue", "a")],
        ["Separator"] = [],
        ["Slider"] = [],
        ["Switch"] = [],
        ["Tabs"] = [("DefaultValue", "a")],
        ["Toast"] = [("Timeout", (Duration)0)],
        ["Toggle"] = [],
        ["ToggleGroup"] = [],
        ["Toolbar"] = [],
        ["Tooltip"] = [("DefaultOpen", true)],
        ["Tooltip+Provider"] = [],
        ["Viewports"] = [],

        // A trigger or an input has other options while its popup is closed, and some parameters belong to one selection mode.
        ["Autocomplete (closed)"] = [("DefaultValue", "a")],
        ["Combobox (closed)"] = [],
        ["Combobox (multiple)"] = [("DefaultOpen", true), ("Multiple", true), ("DefaultValues", s_a)],
        ["ContextMenu (closed)"] = [],
        ["Dialog (closed)"] = [],
        ["Drawer (closed)"] = [],
        ["Menu (closed)"] = [],
        ["NavigationMenu (closed)"] = [],
        ["Popover (closed)"] = [],
        ["PreviewCard (closed)"] = [],
        ["Select (closed)"] = [],
        ["Select (multiple)"] = [("DefaultOpen", true), ("Multiple", true), ("DefaultValues", s_a)],
        ["Slider+Range"] = [("DefaultValues", s_range)],
        ["Tooltip (closed)"] = [],
    };

    // A change the test does not make, by `Part.Parameter`, or by the parameter's name for every part, each with its reason. A
    // parameter that is not here and whose type the pool does not know fails the test.
    private static readonly Dictionary<string, string> s_unchanged = new(StringComparer.Ordinal)
    {
        ["RenderElement.State"] = "the tree's state type has one value",
        ["CheckedExpression"] = "names a field of an EditContext, which no tree has",
        ["ValueExpression"] = "names a field of an EditContext, which no tree has",
        ["ValuesExpression"] = "names a field of an EditContext, which no tree has",
    };

    // The parameters of one selection mode throw in the other.
    private static readonly HashSet<string> s_ofOneValue = new(StringComparer.Ordinal) { "DefaultValue", "Multiple", "OnValueChange", "OnValueCommitted", "Value", "ValueChanged", "ValueContent" };
    private static readonly HashSet<string> s_ofManyValues = new(StringComparer.Ordinal) { "DefaultValues", "OnValuesChange", "OnValuesCommitted", "Values", "ValuesChanged", "ValuesContent" };

    /// <summary>The values one parameter of one part takes, one after another.</summary>
    private sealed record Change(string Path, Type Part, string Name, object?[] Values);

    /// <summary>One mount of a family's tree: a controlled value, with which it starts, or changes that each end as they began.</summary>
    private sealed record Visit(string Family, Change[] Changes, bool Controlled);

    [Fact(DisplayName = "port: every parameter of every part is changed in one of the static trees, or is named with a reason")]
    [Trait("Requirement", "ADR16-11")]
    [Trait("Coverage", "release-readiness")]
    public async Task Every_parameter_is_changed_in_a_tree()
    {
        HashSet<string> changed = new(StringComparer.Ordinal);
        foreach (Visit visit in await VisitsAsync([]))
        {
            changed.UnionWith(visit.Changes.Select(change => $"{NameOf(change.Part)}.{change.Name}"));
        }

        string[] missing =
        [..
            from part in typeof(Button).Assembly.GetExportedTypes()
            where !part.IsAbstract && part.IsAssignableTo(typeof(IComponent))
            from property in part.GetProperties()
            where property.GetCustomAttribute<ParameterAttribute>() is { CaptureUnmatchedValues: false } && !IsUnchanged(part, property)
            let name = $"{NameOf(part)}.{property.Name}"
            where !changed.Contains(name)
            select name,
        ];
        Assert.True(missing.Length == 0, string.Join(' ', missing));
    }

    [Theory(DisplayName = "port: a changed parameter of any part reaches every part below skipped static content, as it does with the skip off")]
    [Trait("Requirement", "ADR16-11")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_changed_parameter_reaches_every_part_below_static_content(bool developmentWarnings)
    {
        List<string> problems = [];
        Visit[] visits = await VisitsAsync(problems);

        // Several parts share a mount, which costs more than the changes. What differs is looked at again, each part in a mount
        // of its own, so that a report holds no difference an earlier part left behind.
        IEnumerable<Visit> shared =
            from family in visits.Where(visit => !visit.Controlled).GroupBy(visit => visit.Family, StringComparer.Ordinal)
            from chunk in family.Chunk(8)
            select new Visit(family.Key, [.. chunk.SelectMany(visit => visit.Changes)], Controlled: false);
        List<string> differences = await CompareAsync([.. shared, .. visits.Where(visit => visit.Controlled)], developmentWarnings);
        if (differences.Count > 0)
        {
            List<string> isolated = await CompareAsync(visits, developmentWarnings);
            problems.AddRange(isolated.Count > 0 ? isolated : differences);
        }

        Assert.True(problems.Count == 0, $"{problems.Count} problems:\n{string.Join('\n', problems)}");
    }

    private static async Task<List<string>> CompareAsync(Visit[] visits, bool developmentWarnings)
    {
        (string Change, string Shown)[][] skipped = await ObserveAsync(visits, skip: true, developmentWarnings);
        (string Change, string Shown)[][] rendered = await ObserveAsync(visits, skip: false, developmentWarnings);
        List<string> differences = [];
        foreach (((string change, string skip), (string _, string plain)) in skipped.SelectMany(visit => visit).Zip(rendered.SelectMany(visit => visit)))
        {
            if (plain.StartsWith(Threw, StringComparison.Ordinal))
            {
                differences.Add($"{change}: {plain}");
            }
            else if (!string.Equals(skip, plain, StringComparison.Ordinal))
            {
                differences.Add($"{change}: with the skip the tree differs\n{Difference(skip, plain)}");
            }
        }

        // The first difference of a parameter; what follows may only repeat it.
        return [.. differences.DistinctBy(static difference => difference.Split(" = ")[0])];
    }

    // The components of a family's tree by their path, with the parameters the tree gives them.
    internal static async Task<Dictionary<string, (Type Type, IReadOnlyDictionary<string, object?> Given)>> PartsAsync(string family)
    {
        Dictionary<string, (Type Type, IReadOnlyDictionary<string, object?> Given)> found = new(StringComparer.Ordinal);
        await using BunitContext context = Context(new RecordingRuntime());
        Mount(context, family).Render(p => p.Add(x => x.Found, found));
        return found.Where(part => part.Value.Type.Assembly == typeof(Button).Assembly).ToDictionary(StringComparer.Ordinal);
    }

    private static async Task<Visit[]> VisitsAsync(List<string> problems)
    {
        List<Visit> visits = [];
        foreach (string family in s_trees.Keys)
        {
            bool manyValues = s_trees[family].Any(parameter => parameter.Name is "Multiple" or "DefaultValues");
            visits.AddRange((await PartsAsync(family)).SelectMany(part => VisitsOf(family, part.Key, part.Value.Type, part.Value.Given, manyValues, problems)));
        }

        return [.. visits];
    }

    private static string NameOf(Type part) => part.Name.Split('`')[0];

    private static bool IsUnchanged(Type part, PropertyInfo property) => s_unchanged.ContainsKey(property.Name) || s_unchanged.ContainsKey($"{NameOf(part)}.{property.Name}");

    // A controlled value has a mount of its own, which starts with its first value; the other parameters of a part change one
    // after another in one mount, each back to what the tree gives.
    private static IEnumerable<Visit> VisitsOf(string family, string path, Type part, IReadOnlyDictionary<string, object?> given, bool manyValues, List<string> problems)
    {
        List<Change> shared = [];
        object fresh = Activator.CreateInstance(part)!;
        bool hasManyValues = part.GetProperties().Any(static property => s_ofManyValues.Contains(property.Name));
        foreach (PropertyInfo property in part.GetProperties())
        {
            if (property.GetCustomAttribute<ParameterAttribute>() is not { } parameter || IsUnchanged(part, property)
                || (hasManyValues && (manyValues ? s_ofOneValue : s_ofManyValues).Contains(property.Name)))
            {
                continue;
            }

            if (parameter.CaptureUnmatchedValues)
            {
                shared.Add(new Change(path, part, property.Name, [s_unmatched, s_withdrawn]));
                continue;
            }

            object? original = given.TryGetValue(property.Name, out object? value) ? value : property.GetValue(fresh);
            object?[] values = ParameterPool.ValuesOf(property, original) ?? [];
            if (values.All(value => Equals(value, original)))
            {
                problems.Add($"{NameOf(part)}.{property.Name}: ParameterPool has no other value for {property.PropertyType}");
            }
            else if (part.GetProperty(property.Name + "Changed") is not null)
            {
                yield return new Visit(family, [new Change(path, part, property.Name, [.. values, values[0]])], Controlled: true);
            }
            else
            {
                if (string.Equals(property.Name, "Enabled", StringComparison.Ordinal))
                {
                    // A part that joins later than the parts around it.
                    yield return new Visit(family, [new Change(path, part, property.Name, [false, true, false])], Controlled: true);
                }

                shared.Add(new Change(path, part, property.Name, [values.First(value => !Equals(value, original)), original]));
            }
        }

        // What takes the content away and brings it back comes last.
        yield return new Visit(family, [.. shared.OrderBy(change => change.Name is "ChildContent" or "Render" or "RenderFunction" or "Enabled")], Controlled: false);
    }

    private static async Task<(string Change, string Shown)[][]> ObserveAsync(Visit[] visits, bool skip, bool developmentWarnings)
    {
        AppContext.SetSwitch(SkipSwitch, skip);
        AppContext.SetSwitch(WarningsSwitch, developmentWarnings);
        PartRenderFragments.ResetSwitch();
        try
        {
            (string, string)[][] shown = new (string, string)[visits.Length][];
            await Parallel.ForAsync(0, visits.Length, Xunit.TestContext.Current.CancellationToken, async (visit, _) => shown[visit] = await ObserveAsync(visits[visit], skip));
            return shown;
        }
        finally
        {
            AppContext.SetSwitch(SkipSwitch, true);
            AppContext.SetSwitch(WarningsSwitch, true);
            PartRenderFragments.ResetSwitch();
        }
    }

    // The tree's markup and the options of its live behaviors after each change. Without the skip every part renders at every
    // parameter set, as Blazor has it: the switch alone leaves the parts without content their skip.
    private static async Task<(string Change, string Shown)[]> ObserveAsync(Visit visit, bool skip)
    {
        List<(string, string)> result = [];
        BunitContext? context = null;
        IRenderedComponent<PatchedTree>? cut = null;
        RecordingRuntime runtime = new();
        string start = string.Empty;
        try
        {
            foreach ((string path, Type part, string name, object?[] values) in visit.Changes)
            {
                // A change that closed a popup, say, leaves the next ones less to change: they get a new tree. Content that
                // was taken away and brought back differs in its ids alone.
                if (cut is null || !string.Equals(WithoutIds(cut), start, StringComparison.Ordinal))
                {
                    await Remount(visit.Controlled ? path : null, visit.Controlled ? Given(name, values[0]) : null);
                }

                string? failure = null;
                foreach (object? value in visit.Controlled ? values[1..] : values)
                {
                    if (failure is null)
                    {
                        try
                        {
                            RenderEveryPart();
                            cut!.Render(p => p.Add(x => x.Path, path).Add(x => x.Given, Given(name, value)));
                            RenderEveryPart();
                            cut!.Render();
                            failure = string.Equals(cut!.Instance.Reached, path, StringComparison.Ordinal) ? null : "the tree does not hold the part";
                        }
                        catch (Exception exception)
                        {
                            failure = exception.Message;
                            cut = null;
                        }
                    }

                    string shown = failure is null ? Normalize(cut!.Markup) + Settled(runtime.Behaviors.Describe()) : $"{Threw} {failure}";
                    result.Add(($"{NameOf(part)}.{name} = {value ?? "null"} ({visit.Family}{path})", shown));
                }
            }

            return [.. result];
        }
        finally
        {
            await (context?.DisposeAsync() ?? ValueTask.CompletedTask);
        }

        void RenderEveryPart()
        {
            if (!skip)
            {
                context!.Services.GetRequiredService<PartIdGenerator>().ConfigurationChanged();
            }
        }

        async Task Remount(string? path, IReadOnlyDictionary<string, object?>? given)
        {
            await (context?.DisposeAsync() ?? ValueTask.CompletedTask);
            runtime = new RecordingRuntime();
            context = Context(runtime);
            cut = Mount(context, visit.Family, path, given);
            cut.Render();
            start = WithoutIds(cut);
        }
    }

    private static string WithoutIds(IRenderedComponent<PatchedTree> cut) => GeneratedIds().Replace(Normalize(cut.Markup), string.Empty);

    [GeneratedRegex("(?<=base-ui-(p-)?)[0-9]+", RegexOptions.ExplicitCapture, matchTimeoutMilliseconds: 10_000)]
    private static partial Regex GeneratedIds();

    // The unmatched attributes arrive as parameters of their own.
    private static Dictionary<string, object?> Given(string name, object? value) =>
        string.Equals(name, nameof(Button.AdditionalAttributes), StringComparison.Ordinal)
            ? (Dictionary<string, object?>)value!
            : new(StringComparer.Ordinal) { [name] = value };

    private static BunitContext Context(RecordingRuntime runtime)
    {
        BunitContext context = new();
        context.Services.AddSingleton<IJSRuntime>(runtime);
        context.Services.AddIodineHeadlessBlazor();
        context.Renderer.SetRendererInfo(new RendererInfo("Server", isInteractive: true));
        return context;
    }

    private static IRenderedComponent<PatchedTree> Mount(BunitContext context, string family, string? path = null, IReadOnlyDictionary<string, object?>? given = null) =>
        context.Render<PatchedTree>(p => p
            .Add(x => x.Family, family)
            .Add(x => x.Root, s_trees.GetValueOrDefault(family, []).ToDictionary(pair => pair.Name, pair => pair.Value, StringComparer.Ordinal))
            .Add(x => x.Path, path)
            .Add(x => x.Given, given));

    // Two values known only after the render that mounts an element reach a closed popup's options at its next render or its
    // opening, whichever comes first, and the modules read them while it is open: MountedWhileOpenTests has the open ones.
    private static string Settled(string options) =>
        NamedElement().Replace(ProviderToken().Replace(ClosedTrigger().Replace(options, "$1"), string.Empty), "element").Replace("\"relayElement\":0,", string.Empty, StringComparison.Ordinal);

    // A popup names its Close parts by Blazor's ids of their elements, which each render of a component draws anew; how many it names stays.
    [GeneratedRegex("""(?<="closeParts":"[^"]*)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}""", RegexOptions.ExplicitCapture, matchTimeoutMilliseconds: 10_000)]
    private static partial Regex NamedElement();

    // A drawer provider's token counts the providers of the process.
    [GeneratedRegex("(?<=iodine-drawer-provider-)[0-9]+", RegexOptions.None, matchTimeoutMilliseconds: 10_000)]
    private static partial Regex ProviderToken();

    [GeneratedRegex("""("session":\{"open":false,)"activeTriggerId":"[^"]*",""", RegexOptions.None, matchTimeoutMilliseconds: 10_000)]
    private static partial Regex ClosedTrigger();

    private static string Normalize(string markup) => ReferenceIds().Replace(markup, string.Empty).Replace("><", ">\n<", StringComparison.Ordinal);

    // Blazor's own ids: handlers and captured elements, renumbered by each render of a component.
    [GeneratedRegex("""\s(blazor:[\w:]+|blazor:elementReference)="[^"]*"|\s_bl_[\w-]+(="")?""", RegexOptions.ExplicitCapture, matchTimeoutMilliseconds: 10_000)]
    private static partial Regex ReferenceIds();

    // The lines only one side has, paired in order and cut to the text around their first difference.
    private static string Difference(string skipped, string rendered)
    {
        List<string> onlySkipped = [.. skipped.Split('\n').Order(StringComparer.Ordinal)];
        List<string> onlyRendered = [];
        foreach (string line in rendered.Split('\n').Order(StringComparer.Ordinal))
        {
            if (!onlySkipped.Remove(line))
            {
                onlyRendered.Add(line);
            }
        }

        StringBuilder text = new();
        for (int i = 0; i < Math.Max(onlySkipped.Count, onlyRendered.Count); i++)
        {
            string on = i < onlySkipped.Count ? onlySkipped[i] : "";
            string off = i < onlyRendered.Count ? onlyRendered[i] : "";
            int start = Math.Max(0, on.Zip(off).TakeWhile(pair => pair.First == pair.Second).Count() - 60);
            text.Append("  skip on : ").AppendLine(Cut(on, start)).Append("  skip off: ").AppendLine(Cut(off, start));
        }

        return text.ToString();

        static string Cut(string line, int start) => line.Length <= start ? line : line[start..Math.Min(line.Length, start + 200)];
    }
}
