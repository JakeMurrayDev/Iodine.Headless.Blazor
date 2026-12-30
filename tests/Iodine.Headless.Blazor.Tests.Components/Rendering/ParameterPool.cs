using System.Globalization;
using System.Reflection;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>Two different values for a parameter of any type the library uses, for a test that changes every parameter there is.</summary>
internal static class ParameterPool
{
    private static readonly string[] s_a = ["a"];
    private static readonly string[] s_ab = ["a", "b"];

    /// <summary>Makes two values for a parameter.</summary>
    /// <param name="property">The parameter.</param>
    /// <param name="given">The value the part has.</param>
    /// <returns>The values, or <see langword="null"/> for a type the pool does not know.</returns>
    public static object?[]? ValuesOf(PropertyInfo property, object? given)
    {
        Type type = Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;
        return type switch
        {
            _ when type == typeof(bool) => [false, true],
            _ when type == typeof(string) => property.Name switch
            {
                "Format" => ["F1", "F2"],
                "DefaultTagName" => ["b", "i"],
                "Id" => ["id-a", "id-b"],
                _ => ["a", "b"],
            },
            _ when type == typeof(int) => [2, 3],
            _ when type == typeof(double) => [10d, 30d],
            _ when type.IsEnum => [Enum.GetValues(type).GetValue(0), Enum.GetValues(type).GetValue(1)],
            _ when type == typeof(CultureInfo) => [CultureInfo.GetCultureInfo("en-US"), CultureInfo.GetCultureInfo("de-DE")],
            _ when type == typeof(Duration) => [(Duration)100, (Duration)200],
            _ when type == typeof(ModalValue) => [(ModalValue)true, (ModalValue)false],
            _ when type == typeof(FocusTargetValue) => [(FocusTargetValue)true, (FocusTargetValue)false],
            _ when type == typeof(PortalContainerValue) => [(PortalContainerValue)"a", (PortalContainerValue)"b"],
            _ when type == typeof(AnchorValue) => [(AnchorValue)"a", (AnchorValue)"b"],
            _ when type == typeof(OffsetValue) => [(OffsetValue)1d, (OffsetValue)2d],
            _ when type == typeof(CollisionBoundaryValue) => [(CollisionBoundaryValue)new Rect(0, 0, 1, 1), (CollisionBoundaryValue)new Rect(0, 0, 2, 2)],
            _ when type == typeof(CollisionPaddingValue) => [(CollisionPaddingValue)1d, (CollisionPaddingValue)2d],
            _ when type == typeof(CollisionAvoidance) => [new CollisionAvoidance(CollisionAvoidanceMode.Flip), new CollisionAvoidance(CollisionAvoidanceMode.Shift)],
            _ when type == typeof(SnapPointValue) => [(SnapPointValue)0.5, (SnapPointValue)1d],
            _ when type == typeof(AutoHighlightValue) => [(AutoHighlightValue)true, (AutoHighlightValue)false],
            _ when type == typeof(StepValue) => [(StepValue)1d, (StepValue)2d],
            _ when type == typeof(MatchValue) => [(MatchValue)true, (MatchValue)false],
            _ when type == typeof(OverflowEdgeThresholdValue) => [(OverflowEdgeThresholdValue)1d, (OverflowEdgeThresholdValue)2d],
            _ when type == typeof(NumberFormatOptions) => [(NumberFormatOptions)"F1", (NumberFormatOptions)"F2"],
            _ when type == typeof(FormErrors) => [new FormErrors { ["a"] = "x" }, new FormErrors { ["a"] = "y" }],
            _ when type == typeof(IReadOnlyList<string>) => [s_a, s_ab],
            _ when type == typeof(IReadOnlyList<double>) => [new[] { 10d, 20d }, new[] { 10d, 40d }],
            _ when type == typeof(IReadOnlyList<SwipeDirection>) => [new[] { SwipeDirection.Up }, new[] { SwipeDirection.Left }],
            _ when type == typeof(IReadOnlyList<SnapPointValue>) => [new SnapPointValue[] { 0.5, 1d }, new SnapPointValue[] { 0.25, 1d }],
            _ when type == typeof(IReadOnlyList<LabeledValue<string>>) => [new LabeledValue<string>[] { new("a", "A") }, new LabeledValue<string>[] { new("a", "Z") }],
            _ when type == typeof(IReadOnlyList<LabeledValueGroup<string>>) => [new LabeledValueGroup<string>[] { new("g", [new("a", "A")]) }, new LabeledValueGroup<string>[] { new("g", [new("a", "Z")]) }],
            _ when type == typeof(IReadOnlyList<ComboboxItemGroup<string>>) => [new ComboboxItemGroup<string>[] { new("g", s_a) }, new ComboboxItemGroup<string>[] { new("g", s_ab) }],
            _ when type == typeof(IReadOnlyDictionary<string, string?>) => [Map<string?>("A"), Map<string?>("Z")],
            _ when type == typeof(IReadOnlyDictionary<string, object>) => [Map<object>("A"), Map<object>("Z")],
            _ when type == typeof(ToastObject<string>) => [(ToastObject<string>)given! with { Title = "x" }, (ToastObject<string>)given with { Title = "y" }],
            _ when type == typeof(EmptyState) => [new EmptyState(), new EmptyState()],
            _ when type == typeof(RenderFragment) => string.Equals(property.Name, "Render", StringComparison.Ordinal) ? [s_section, s_article] : [s_x, s_y],
            _ when type == typeof(Func<string, string>) => [(Func<string, string>)(static value => "x" + value), (Func<string, string>)(static value => "y" + value)],
            _ when type == typeof(Func<string, string, bool>) => [(Func<string, string, bool>)(static (_, _) => true), (Func<string, string, bool>)(static (_, _) => false)],
            _ when type == typeof(Func<string, string, Func<string, string>?, bool>) => [(Func<string, string, Func<string, string>?, bool>)(static (_, _, _) => true), (Func<string, string, Func<string, string>?, bool>)(static (_, _, _) => false)],
            _ when type == typeof(Func<InteractionType, FocusTargetValue?>) => [(Func<InteractionType, FocusTargetValue?>)(static _ => true), (Func<InteractionType, FocusTargetValue?>)(static _ => false)],
            _ when type == typeof(Func<string, double?, string>) => [(Func<string, double?, string>)(static (_, _) => "x"), (Func<string, double?, string>)(static (_, _) => "y")],
            _ when type == typeof(Func<string, double, string>) => [(Func<string, double, string>)(static (_, _) => "x"), (Func<string, double, string>)(static (_, _) => "y")],
            _ when type == typeof(Func<string, double, int, string?>) => [(Func<string, double, int, string?>)(static (_, _, _) => "x"), (Func<string, double, int, string?>)(static (_, _, _) => "y")],
            _ when type == typeof(Func<int, string?>) => [(Func<int, string?>)(static _ => "x"), (Func<int, string?>)(static _ => "y")],
            _ when type == typeof(Func<FieldValidationArguments, ValueTask<FieldValidationResult?>>) => [(Func<FieldValidationArguments, ValueTask<FieldValidationResult?>>)(static _ => new("x")), (Func<FieldValidationArguments, ValueTask<FieldValidationResult?>>)(static _ => new("y"))],
            _ when type.Name.EndsWith("Handle`1", StringComparison.Ordinal) || type == typeof(ToastManager<string>) => [Activator.CreateInstance(type), Activator.CreateInstance(type)],
            { IsGenericType: true } when property.Name is "ClassValue" => Of(typeof(ClassOf<>), type.GenericTypeArguments[0]),
            { IsGenericType: true } when property.Name is "StyleValue" => Of(typeof(StyleOf<>), type.GenericTypeArguments[0]),
            { IsGenericType: true } when property.Name is "RenderFunction" => Of(typeof(FunctionOf<>), type.GenericTypeArguments[0].GenericTypeArguments[0]),
            { IsGenericType: true } when type.GetGenericTypeDefinition() == typeof(EventCallback<>) => Of(typeof(CallbackOf<>), type.GenericTypeArguments[0]),
            { IsGenericType: true } when type.GetGenericTypeDefinition() == typeof(RenderFragment<>) => Of(typeof(TemplateOf<>), type.GenericTypeArguments[0]),
            { IsGenericType: true } when type.GetGenericTypeDefinition() == typeof(StateAttributesMapping<>) => [Activator.CreateInstance(type), Activator.CreateInstance(type)],
            _ => null,
        };
    }

    private static Dictionary<string, TValue> Map<TValue>(TValue value) => new(StringComparer.Ordinal) { ["a"] = value };

    private static object?[] Of(Type holder, Type argument) =>
        (object?[])holder.MakeGenericType(argument).GetField("Values", BindingFlags.Static | BindingFlags.Public)!.GetValue(null)!;

    // Static lambdas throughout: the render skip accepts them, so a part that misses the change shows it.
    private static readonly RenderFragment s_x = static builder => builder.AddContent(0, "x");
    private static readonly RenderFragment s_y = static builder => builder.AddContent(0, "y");
    private static readonly RenderFragment s_section = static builder => Element(builder, "section");
    private static readonly RenderFragment s_article = static builder => Element(builder, "article");

    private static void Element(RenderTreeBuilder builder, string tag)
    {
        builder.OpenElement(0, tag);
        builder.CloseElement();
    }

    private static class ClassOf<TState>
    {
        public static readonly object?[] Values = [(Func<TState, string?>)(static _ => "a"), (Func<TState, string?>)(static _ => "b")];
    }

    private static class StyleOf<TState>
    {
        public static readonly object?[] Values = [(Func<TState, string?>)(static _ => "color:red"), (Func<TState, string?>)(static _ => "color:blue")];
    }

    private static class CallbackOf<TValue>
    {
        public static readonly object?[] Values = [default(EventCallback<TValue>), new EventCallback<TValue>(null, (Action<TValue>)(static _ => { }))];
    }

    private static class TemplateOf<TContext>
    {
        public static readonly object?[] Values = [(RenderFragment<TContext>)(static _ => s_x), (RenderFragment<TContext>)(static _ => s_y)];
    }

    private static class FunctionOf<TState>
    {
        public static readonly object?[] Values = [With("section"), With("article")];

        private static RenderFragment<RenderProps<TState>> With(string tag) => props => builder =>
        {
            builder.OpenElement(0, tag);
            builder.AddMultipleAttributes(1, props.Attributes);
            builder.AddContent(2, props.ChildContent);
            builder.CloseElement();
        };
    }
}
