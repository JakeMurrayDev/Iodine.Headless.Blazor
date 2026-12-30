using System.Reflection;
using Bunit;
using ConsumerApp.Defaults;
using ConsumerApp.Support;
using Iodine.Headless.Blazor;
using Microsoft.AspNetCore.Components;

namespace ConsumerApp;

/// <summary>
/// The defaults a part works out when it renders. The property is <see langword="null"/>, so <c>Baselines/Components.txt</c>
/// cannot say what leaving the parameter out means; the value Base UI documents is written out here instead.
/// </summary>
public sealed class EffectiveDefaultTests
{
    private static readonly CollisionAvoidance s_dropdown = new(FallbackAxisSide: FallbackAxisSide.None);
    private static readonly CollisionAvoidance s_popup = new(FallbackAxisSide: FallbackAxisSide.End);

    private static readonly (string Part, Side Side, Align Align, double SideOffset, double AlignOffset, CollisionAvoidance Avoidance)[] s_positioners =
    [
        ("AutocompletePositioner", Side.Bottom, Align.Center, 0, 0, s_dropdown),
        ("ComboboxPositioner", Side.Bottom, Align.Center, 0, 0, s_dropdown),
        ("ContextMenuPositioner", Side.Bottom, Align.Start, -5, 2, s_dropdown),
        ("ContextMenuPositioner in a submenu", Side.InlineEnd, Align.Start, 0, 0, s_popup),
        ("MenuPositioner", Side.Bottom, Align.Center, 0, 0, s_dropdown),
        ("MenuPositioner in a menubar", Side.Bottom, Align.Start, 0, 0, s_dropdown),
        ("MenuPositioner in a vertical menubar", Side.InlineEnd, Align.Start, 0, 0, s_dropdown),
        ("MenuPositioner in a submenu", Side.InlineEnd, Align.Start, 0, 0, s_popup),
        ("NavigationMenuPositioner", Side.Bottom, Align.Center, 0, 0, s_dropdown),
        ("PopoverPositioner", Side.Bottom, Align.Center, 0, 0, s_popup),
        ("PreviewCardPositioner", Side.Bottom, Align.Center, 0, 0, s_popup),
        ("SelectPositioner", Side.Bottom, Align.Center, 0, 0, s_dropdown),
        ("ToastPositioner", Side.Top, Align.Center, 0, 0, s_popup),
        ("TooltipPositioner", Side.Top, Align.Center, 0, 0, s_popup),
    ];

    // Per case of DefaultsPage and parameter: the default, and a value that must make a difference.
    private static readonly Dictionary<string, (object Default, object Other)> s_defaults = new(s_positioners.SelectMany(RowsOf), StringComparer.Ordinal)
    {
        ["AccordionPanel.HiddenUntilFound"] = (false, true),
        ["AccordionPanel.KeepMounted"] = (false, true),
        ["AutocompleteRoot.AutoHighlight"] = ((AutoHighlightValue)false, (AutoHighlightValue)true),
        ["AvatarFallback.Delay"] = ((Duration)0, (Duration)100_000),
        ["CollapsibleTrigger.Disabled"] = (false, true),
        ["ContextMenuSubmenuTrigger.CloseDelay"] = ((Duration)0, (Duration)1),
        ["ContextMenuSubmenuTrigger.Delay"] = ((Duration)100, (Duration)1),
        ["DialogRoot.Modal"] = ((ModalValue)true, (ModalValue)false),
        ["DrawerRoot.Modal"] = ((ModalValue)true, (ModalValue)false),
        ["DrawerRoot.SwipeDirection"] = (SwipeDirection.Down, SwipeDirection.Left),
        ["DrawerSwipeArea.SwipeDirection"] = (SwipeDirection.Up, SwipeDirection.Left),
        ["FieldError.Match"] = ((MatchValue)false, (MatchValue)true),
        ["MenuFilterProvider.AutoHighlight"] = ((AutoHighlightValue)false, (AutoHighlightValue)true),
        ["MenuRoot.Modal"] = (true, false),
        ["MenuSubmenuTrigger.CloseDelay"] = ((Duration)0, (Duration)1),
        ["MenuSubmenuTrigger.Delay"] = ((Duration)100, (Duration)1),
        ["MenuTrigger opening on hover.CloseDelay"] = ((Duration)0, (Duration)1),
        ["MenuTrigger opening on hover.Delay"] = ((Duration)100, (Duration)1),
        ["MenuTrigger.OpenOnHover"] = (false, true),
        ["NavigationMenuRoot.CloseDelay"] = ((Duration)50, (Duration)1),
        ["NavigationMenuRoot.Delay"] = ((Duration)50, (Duration)1),
        ["NumberFieldRoot.Step"] = ((StepValue)1, (StepValue)2),
        ["OtpFieldRoot.InputMode"] = (InputMode.Numeric, InputMode.Text),
        ["OtpFieldRoot.ValidationType"] = (OtpFieldValidationType.Numeric, OtpFieldValidationType.Alpha),
        ["PopoverRoot.Modal"] = ((ModalValue)false, (ModalValue)true),
        ["PopoverTrigger opening on hover.CloseDelay"] = ((Duration)0, (Duration)1),
        ["PopoverTrigger opening on hover.Delay"] = ((Duration)300, (Duration)1),
        ["PreviewCardTrigger.CloseDelay"] = ((Duration)300, (Duration)1),
        ["PreviewCardTrigger.Delay"] = ((Duration)600, (Duration)1),
        ["ScrollAreaRoot.OverflowEdgeThreshold"] = ((OverflowEdgeThresholdValue)0, (OverflowEdgeThresholdValue)1),
        ["SelectPositioner.DisableAnchorTracking"] = (false, true),
        ["SliderRoot.DefaultValue"] = (0d, 5d),
        ["ToastPositioner.DisableAnchorTracking"] = (false, true),
        ["ToastPositioner.Sticky"] = (false, true),
        ["ToastRoot.SwipeDirections"] = (new[] { SwipeDirection.Down, SwipeDirection.Right }, new[] { SwipeDirection.Up }),
        ["ToolbarSeparator.Orientation"] = (Orientation.Vertical, Orientation.Horizontal),
        ["TooltipProvider.Timeout"] = ((Duration)400, (Duration)1),
        ["TooltipTrigger.CloseDelay"] = ((Duration)0, (Duration)1),
        ["TooltipTrigger.Delay"] = ((Duration)600, (Duration)1),
        ["TooltipTrigger.Disabled"] = (false, true),
    };

    // Null has no fixed value to write out for these: a parameter's name on any part, or one part's parameter.
    private static readonly string[] s_withoutRow =
    [
        // Found on the page: the trigger, the document's body, the element to focus, the item's position.
        "Anchor", "Container", "InitialFocus", "FinalFocus", "Index",
        // No value, no limit.
        "Value", "DefaultValue", "SnapPoint", "DefaultSnapPoint", "NumberFieldRoot.Min", "NumberFieldRoot.Max", "NumberFieldScrubArea.TeleportDistance",
        // The field keeps track itself.
        "FieldRoot.Dirty", "FieldRoot.Touched",
        // Each trigger's own delay.
        "TooltipProvider.Delay", "TooltipProvider.CloseDelay",
        // A fixed default (0 ms, OnSubmit, 5000 ms) that shows only as time passes or the user types. The library's own tests
        // fail when it changes: the Field.Root tests for the first, FieldValidationTests ("when not in <Form> the function does
        // not run by default") for the second, ToastManagerPortTests for the third.
        "FieldRoot.ValidationDebounceTime", "FieldRoot.ValidationMode", "ToastProvider.Timeout",
    ];

    public static TheoryData<string> Rows { get; } = [.. s_defaults.Keys];

    [Theory]
    [MemberData(nameof(Rows))]
    public async Task A_parameter_left_out_behaves_as_its_default_written_here(string row)
    {
        (object expected, object other) = s_defaults[row];
        string[] names = row.Split('.');

        string leftOut = await ObserveAsync(names[0], []);

        Assert.Equal(await ObserveAsync(names[0], new() { [names[1]] = expected }), leftOut);
        // A parameter whose value changes nothing here would pass with any default.
        Assert.NotEqual(await ObserveAsync(names[0], new() { [names[1]] = other }), leftOut);
    }

    /// <summary>A new parameter that starts as <see langword="null"/> gets a row, or a line in the list that says why it has none.</summary>
    [Fact]
    public void Every_optional_value_has_a_row_or_a_reason_for_none()
    {
        string[] optional = [.. typeof(Button).Assembly.GetExportedTypes()
            .Where(type => typeof(IComponent).IsAssignableFrom(type))
            .SelectMany(type => type.GetProperties(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
            .Where(property => property.GetCustomAttribute<ParameterAttribute>() is not null && IsOptionalValue(property.PropertyType))
            .Select(property => $"{property.DeclaringType!.Name.Split('`')[0]}.{property.Name}")];
        // "MenuPositioner in a submenu.Side" is a row for MenuPositioner.Side.
        string[] rows = [.. s_defaults.Keys.Select(row => $"{row.Split(' ', '.')[0]}.{row.Split('.')[1]}")];

        Assert.DoesNotContain(optional.Except(rows), parameter => !s_withoutRow.Contains(parameter) && !s_withoutRow.Contains(parameter.Split('.')[1]));
        Assert.All(s_withoutRow, entry => Assert.Contains(optional.Except(rows), parameter => parameter == entry || parameter.EndsWith("." + entry, StringComparison.Ordinal)));
    }

    // A null CollisionAvoidance or list of directions is a value the part chooses; any other null object or text means none.
    private static bool IsOptionalValue(Type type) => Nullable.GetUnderlyingType(type) is not null || type == typeof(CollisionAvoidance) || type == typeof(IReadOnlyList<SwipeDirection>);

    private static IEnumerable<KeyValuePair<string, (object Default, object Other)>> RowsOf(
        (string Part, Side Side, Align Align, double SideOffset, double AlignOffset, CollisionAvoidance Avoidance) positioner)
    {
        // A side given to a context menu turns its two offsets off, so there they have to be given with it.
        yield return new(positioner.Part + (positioner.Part == "ContextMenuPositioner" ? " with its offsets.Side" : ".Side"), (positioner.Side, Side.Left));
        yield return new(positioner.Part + ".Align", (positioner.Align, Align.End));
        yield return new(positioner.Part + ".SideOffset", ((OffsetValue)positioner.SideOffset, (OffsetValue)7));
        yield return new(positioner.Part + ".AlignOffset", ((OffsetValue)positioner.AlignOffset, (OffsetValue)7));
        yield return new(positioner.Part + ".CollisionAvoidance", (positioner.Avoidance, new CollisionAvoidance(Side: CollisionAvoidanceMode.None)));
        yield return new(positioner.Part + ".CollisionBoundary", (CollisionBoundaryValue.ClippingAncestors, (CollisionBoundaryValue)new Rect(1, 2, 3, 4)));
        yield return new(positioner.Part + ".CollisionPadding", ((CollisionPaddingValue)5, (CollisionPaddingValue)7));
        // A context menu ignores it, except in its submenus.
        if (positioner.Part != "ContextMenuPositioner")
        {
            yield return new(positioner.Part + ".ArrowPadding", (5d, 7d));
        }

        if (!positioner.Part.StartsWith("ContextMenuPositioner", StringComparison.Ordinal))
        {
            yield return new(positioner.Part + ".PositionMethod", (PositionMethod.Absolute, PositionMethod.Fixed));
        }
    }

    // What a part makes of its parameters: the markup, and the options it gives the browser's scripts.
    private static async Task<string> ObserveAsync(string part, Dictionary<string, object> values)
    {
        await using ConsumerContext context = new();
        IRenderedComponent<DefaultsPage> page = context.Render<DefaultsPage>(parameters => parameters.Add(x => x.Part, part).Add(x => x.Values, values));
        await ConsumerContext.SettleAsync(page);
        IEnumerable<string> options = context.JSInterop.Invocations
            .SelectMany(invocation => invocation.Arguments.OfType<string>())
            .Select(WithoutModuleDefaults)
            .Distinct()
            .Order(StringComparer.Ordinal);
        return string.Join('\n', options.Prepend(MarkupText.WithoutBunitAttributes(page.Markup)));
    }

    // What the positioning module takes a missing option to mean (js/positioning.test.ts holds it): left out or sent, the same.
    private static string WithoutModuleDefaults(string options) => options
        .Replace("\"collisionBoundary\":\"clipping-ancestors\",", string.Empty, StringComparison.Ordinal)
        .Replace("\"collisionPadding\":5,", string.Empty, StringComparison.Ordinal)
        .Replace("\"collisionAvoidance\":{\"fallbackAxisSide\":\"end\"},", string.Empty, StringComparison.Ordinal);
}
