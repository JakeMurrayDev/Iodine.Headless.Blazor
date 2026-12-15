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
/// Each title renders a family's tree whose content captures nothing, gives the root another value of one parameter and gives
/// it the first one back, once with the static-content skip and once without it. The markup and the options each live browser-side
/// behavior holds must be the same: a part below a skipped one learns of the change from its context or store, or the two
/// differ. Every parameter of the root with two values the test can make is taken, so a new parameter is covered when it is
/// added.
/// </summary>
[Collection(StaticContentSkipCollection.Name)]
public sealed partial class StaticContentEquivalenceTests
{
    private const string SkipSwitch = "Iodine.Headless.Blazor.SkipStaticContentRenders";
    private const string WarningsSwitch = "Iodine.Headless.Blazor.DevelopmentWarnings";

    private static readonly string[] s_a = ["a"];
    private static readonly string[] s_ab = ["a", "b"];

    internal static readonly Dictionary<string, (Type Root, (string Name, object Value)[] Base)> s_trees = new(StringComparer.Ordinal)
    {
        ["Accordion"] = (typeof(AccordionRoot<string>), [("DefaultValue", s_a)]),
        ["AlertDialog"] = (typeof(AlertDialogRoot<NoPayload>), [("DefaultOpen", true)]),
        ["Autocomplete"] = (typeof(AutocompleteRoot<string>), [("DefaultOpen", true)]),
        ["Avatar"] = (typeof(AvatarRoot), []),
        ["Button"] = (typeof(Button), []),
        ["Checkbox"] = (typeof(CheckboxRoot), []),
        ["CheckboxGroup"] = (typeof(CheckboxGroup), [("DefaultValue", s_a), ("AllValues", s_ab)]),
        ["Collapsible"] = (typeof(CollapsibleRoot), [("DefaultOpen", true)]),
        ["Combobox"] = (typeof(ComboboxRoot<string>), [("DefaultOpen", true)]),
        ["Combobox+Chips"] = (typeof(ComboboxRoot<string>), [("Multiple", true), ("DefaultValues", s_ab)]),
        ["Combobox+Items"] = (typeof(ComboboxRoot<string>), [("DefaultOpen", true), ("Items", s_ab)]),
        ["ContextMenu"] = (typeof(ContextMenuRoot), [("DefaultOpen", true)]),
        ["Csp"] = (typeof(CspProvider), []),
        ["Dialog"] = (typeof(DialogRoot<NoPayload>), [("DefaultOpen", true)]),
        ["Direction"] = (typeof(DirectionProvider), []),
        ["Drawer"] = (typeof(DrawerRoot<NoPayload>), [("DefaultOpen", true)]),
        ["Drawer+Provider"] = (typeof(DrawerProvider), []),
        ["Field"] = (typeof(FieldRoot), []),
        ["Field+Checkbox"] = (typeof(FieldRoot), []),
        ["Field+CheckboxGroup"] = (typeof(FieldRoot), []),
        ["Field+Combobox"] = (typeof(FieldRoot), []),
        ["Field+NumberField"] = (typeof(FieldRoot), []),
        ["Field+OtpField"] = (typeof(FieldRoot), []),
        ["Field+RadioGroup"] = (typeof(FieldRoot), []),
        ["Field+Select"] = (typeof(FieldRoot), []),
        ["Field+Slider"] = (typeof(FieldRoot), []),
        ["Field+Switch"] = (typeof(FieldRoot), []),
        ["Fieldset"] = (typeof(FieldsetRoot), []),
        ["Form"] = (typeof(Form), []),
        ["Input"] = (typeof(Input), []),
        ["Menu"] = (typeof(MenuRoot<NoPayload>), [("DefaultOpen", true)]),
        ["Menu+Filter"] = (typeof(MenuFilterProvider), [("DefaultValue", "zz")]),
        ["Menubar"] = (typeof(Menubar), []),
        ["Meter"] = (typeof(MeterRoot), [("Value", 20d)]),
        ["NavigationMenu"] = (typeof(NavigationMenuRoot<string>), [("DefaultValue", "a")]),
        ["NumberField"] = (typeof(NumberFieldRoot), []),
        ["OtpField"] = (typeof(OtpFieldRoot), [("Length", 2)]),
        ["Popover"] = (typeof(PopoverRoot<NoPayload>), [("DefaultOpen", true)]),
        ["PreviewCard"] = (typeof(PreviewCardRoot<NoPayload>), [("DefaultOpen", true)]),
        ["Progress"] = (typeof(ProgressRoot), [("Value", 20d)]),
        ["RadioGroup"] = (typeof(RadioGroup<string>), []),
        ["Scope"] = (typeof(PartIdScope), [("Prefix", "p")]),
        ["ScrollArea"] = (typeof(ScrollAreaRoot), []),
        ["Select"] = (typeof(SelectRoot<string>), [("DefaultOpen", true)]),
        ["Separator"] = (typeof(Separator), []),
        ["Slider"] = (typeof(SliderRoot), []),
        ["Switch"] = (typeof(SwitchRoot), []),
        ["Tabs"] = (typeof(TabsRoot<string>), []),
        ["Toast"] = (typeof(ToastProvider<NoPayload>), [("Timeout", (Duration)0)]),
        ["Toggle"] = (typeof(Toggle), []),
        ["ToggleGroup"] = (typeof(ToggleGroup), []),
        ["Toolbar"] = (typeof(ToolbarRoot), []),
        ["Tooltip"] = (typeof(TooltipRoot<NoPayload>), [("DefaultOpen", true)]),
        ["Tooltip+Provider"] = (typeof(TooltipProvider), []),
        ["Viewports"] = (typeof(DirectionProvider), []),
    };

    public static TheoryData<string, bool> Families()
    {
        TheoryData<string, bool> data = [];
        foreach (string family in s_trees.Keys)
        {
            data.Add(family, true);
            data.Add(family, false);
        }

        return data;
    }

    [Theory(DisplayName = "port: a root's changed parameter reaches every part below skipped static content, as it does with the skip off")]
    [Trait("Requirement", "ADR16-11")]
    [MemberData(nameof(Families))]
    public async Task A_changed_root_parameter_reaches_every_part_below_static_content(string family, bool developmentWarnings)
    {
        (Type root, (string Name, object Value)[] @base) = s_trees[family];
        bool multiple = root.GetProperty("Multiple") is not null;
        StringBuilder differences = new();
        int compared = 0;
        // The chips need the multiple mode, which takes no single value.
        bool many = Array.Exists(@base, pair => string.Equals(pair.Name, "Multiple", StringComparison.Ordinal));
        foreach (PropertyInfo property in root.GetProperties().Where(property => property.GetCustomAttribute<ParameterAttribute>() is { CaptureUnmatchedValues: false } && !(many && (property.Name is "Value" or "Multiple"))))
        {
            // A list of values is the multiple mode's.
            (string Name, object Value)[] given = multiple && string.Equals(property.Name, "Values", StringComparison.Ordinal) ? [.. @base, ("Multiple", true)] : @base;
            foreach ((object first, object second) in ValuesOf(property))
            {
                string skipped = await RunAsync(family, given, property.Name, first, second, skip: true, developmentWarnings);
                string rendered = await RunAsync(family, given, property.Name, first, second, skip: false, developmentWarnings);
                compared++;
                if (!string.Equals(skipped, rendered, StringComparison.Ordinal))
                {
                    differences.Append(property.Name).Append(": ").Append(first).Append(" -> ").Append(second).AppendLine().AppendLine(Difference(skipped, rendered));
                }
            }
        }

        Assert.True(differences.Length == 0, $"{compared} changes compared; with the skip the tree differs after:\n{differences}");
    }

    private static (object First, object Second)[] ValuesOf(PropertyInfo property)
    {
        if (property.Name.StartsWith("Default", StringComparison.Ordinal))
        {
            return [];
        }

        Type type = Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;
        (object, object)? pair = type switch
        {
            _ when type == typeof(bool) => (false, true),
            _ when type == typeof(string) && string.Equals(property.Name, "Format", StringComparison.Ordinal) => ("F1", "F2"),
            _ when type == typeof(string) => ("a", "b"),
            _ when type == typeof(int) => (2, 3),
            _ when type == typeof(double) => (10d, 30d),
            _ when type == typeof(decimal) => (10m, 30m),
            _ when type.IsEnum => (Enum.GetValues(type).GetValue(0)!, Enum.GetValues(type).GetValue(1)!),
            _ when type.IsAssignableFrom(typeof(string[])) && type != typeof(object) => (s_a, s_ab),
            _ when type.IsAssignableFrom(typeof(double[])) && type != typeof(object) => (new[] { 10d, 20d }, new[] { 10d, 40d }),
            _ when type == typeof(System.Globalization.CultureInfo) => (System.Globalization.CultureInfo.GetCultureInfo("en-US"), System.Globalization.CultureInfo.GetCultureInfo("de-DE")),
            _ => null,
        };
        return pair is { } values ? [values, (values.Item2, values.Item1)] : [];
    }

    // The tree's markup and the options of its live behaviors after the first value, the second and the first again.
    private static async Task<string> RunAsync(string family, (string Name, object Value)[] @base, string name, object first, object second, bool skip, bool developmentWarnings)
    {
        AppContext.SetSwitch(SkipSwitch, skip);
        AppContext.SetSwitch(WarningsSwitch, developmentWarnings);
        PartRenderFragments.ResetSwitch();
        BunitContext context = new();
        RecordingRuntime runtime = new();
        try
        {
            context.Services.AddSingleton<IJSRuntime>(runtime);
            context.Services.AddIodineHeadlessBlazor();
            context.Renderer.SetRendererInfo(new RendererInfo("Server", isInteractive: true));
            StringBuilder result = new();
            IRenderedComponent<StaticTree> cut = context.Render<StaticTree>(p => p.Add(x => x.Family, family).Add(x => x.Root, With(@base, name, first)));
            foreach (object value in new[] { second, first })
            {
                cut.Render(p => p.Add(x => x.Root, With(@base, name, value)));
                cut.Render();
                result.Append("<!-- ").Append(value).AppendLine(" -->").AppendLine(Normalize(cut.Markup)).AppendLine(Settled(runtime.Behaviors.Describe()));
            }

            return result.ToString();
        }
        finally
        {
            await context.DisposeAsync();
            AppContext.SetSwitch(SkipSwitch, true);
            AppContext.SetSwitch(WarningsSwitch, true);
            PartRenderFragments.ResetSwitch();
        }
    }

    private static Dictionary<string, object> With((string Name, object Value)[] @base, string name, object value)
    {
        Dictionary<string, object> parameters = new(StringComparer.Ordinal);
        foreach ((string baseName, object baseValue) in @base)
        {
            // A controlled value excludes its default.
            if (!string.Equals(baseName, "Default" + name, StringComparison.Ordinal))
            {
                parameters[baseName] = baseValue;
            }
        }

        parameters[name] = value;
        return parameters;
    }

    // Two values known only after the render that mounts an element reach a closed popup's options at its next render or its
    // opening, whichever comes first, and the modules read them while it is open: MountedWhileOpenTests has the open ones.
    private static string Settled(string options) =>
        ClosedTrigger().Replace(options, "$1").Replace("\"relayElement\":0,", string.Empty, StringComparison.Ordinal);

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
