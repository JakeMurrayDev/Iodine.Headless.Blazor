using AngleSharp.Dom;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>
/// The parts assign their parameters without the framework's reflection and skip a render that would change nothing. What a
/// consumer passes has to mean the same as for any Blazor component. Every host renders with content that captures nothing,
/// so nothing but the parameter under test can make the part render again.
/// </summary>
public sealed class ParameterAssignmentTests : BunitContext
{
    private static readonly RenderFragment s_content = static builder => builder.AddContent(0, "content");

    public ParameterAssignmentTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
    }

    public static TheoryData<string> AttributeChanges() => [.. s_attributeChanges.Keys];

    private static readonly Dictionary<string, ((string Name, object? Value)[] Before, (string Name, object? Value)[] After, string Attribute, string? Expected)> s_attributeChanges = new(StringComparer.Ordinal)
    {
        ["changed value"] = ([("title", "a")], [("title", "b")], "title", "b"),
        ["added"] = ([("title", "a")], [("title", "a"), ("data-x", "1")], "data-x", "1"),
        ["added first"] = ([("title", "a")], [("data-x", "1"), ("title", "a")], "data-x", "1"),
        ["removed, one left"] = ([("title", "a"), ("data-x", "1")], [("title", "a")], "data-x", null),
        ["removed, none left"] = ([("data-x", "1")], [], "data-x", "1"),
        ["set to null"] = ([("data-x", "1")], [("data-x", null)], "data-x", null),
        ["null to a value"] = ([("data-x", null)], [("data-x", "1")], "data-x", "1"),
        ["values swapped"] = ([("data-x", "1"), ("data-y", "2")], [("data-x", "2"), ("data-y", "1")], "data-x", "2"),
        ["reordered with a change"] = ([("data-x", "1"), ("data-y", "2")], [("data-y", "3"), ("data-x", "1")], "data-y", "3"),
        ["true to false"] = ([("hidden", true)], [("hidden", false)], "hidden", null),
        ["number"] = ([("data-x", 1)], [("data-x", 2)], "data-x", "2"),
        ["class, null to a value"] = ([("class", null)], [("class", "on")], "class", "on"),
        ["class, a value to null"] = ([("class", "on")], [("class", null)], "class", null),
        ["parameter changed"] = ([("Disabled", false)], [("Disabled", true)], "disabled", ""),
        ["parameter in another case"] = ([("DISABLED", false)], [("DISABLED", true)], "disabled", ""),
        ["parameter, null for its default"] = ([("Disabled", true)], [("Disabled", null)], "disabled", null),
        ["parameter omitted keeps its value"] = ([("Disabled", true)], [], "disabled", ""),
    };

    // The framework assigns its capture only when a pass has an unmatched value, so a component keeps the last attribute once
    // every one is gone ("removed, none left"); the parts answer as any component does.
    [Theory(DisplayName = "port: a part with static content shows every change of what its consumer passes, as a component of the app does")]
    [Trait("Requirement", "ADR16-11")]
    [MemberData(nameof(AttributeChanges))]
    [Trait("Coverage", "release-readiness")]
    public void A_part_shows_every_change_of_what_it_receives(string change)
    {
        ((string, object?)[] before, (string, object?)[] after, string attribute, string? expected) = s_attributeChanges[change];

        Assert.Equal(expected, ReadAfter(typeof(PlainComponent)));
        Assert.Equal(expected, ReadAfter(typeof(Button)));

        string? ReadAfter(Type component)
        {
            IRenderedComponent<Host> cut = Render<Host>(p => p.Add(x => x.Type, component).Add(x => x.Passed, before));
            cut.Render(p => p.Add(x => x.Passed, after));
            return cut.Find("button").GetAttribute(attribute);
        }
    }

    public static TheoryData<string> Mistakes() => ["wrong type", "attributes given twice"];

    [Theory(DisplayName = "port: a part reports a parameter its consumer got wrong with the framework's own error")]
    [Trait("Requirement", "ADR16-11")]
    [MemberData(nameof(Mistakes))]
    [Trait("Coverage", "release-readiness")]
    public void A_part_reports_a_wrong_parameter_as_the_framework_does(string mistake)
    {
        (string, object?)[] passed = mistake switch
        {
            "wrong type" => [("Disabled", "yes")],
            _ => [("title", "a"), ("AdditionalAttributes", new Dictionary<string, object>(StringComparer.Ordinal) { ["data-x"] = "1" })],
        };

        Exception? ours = Record.Exception(() => Render<Host>(p => p.Add(x => x.Type, typeof(Button)).Add(x => x.Passed, passed)));
        Exception? framework = Record.Exception(() => Render<Host>(p => p.Add(x => x.Type, typeof(PlainComponent)).Add(x => x.Passed, passed)));

        Assert.Equal(Describe(framework, typeof(PlainComponent)), Describe(ours, typeof(Button)));
    }

    [Fact(DisplayName = "port: a part calls the handler its consumer passed last")]
    [Trait("Requirement", "ADR16-11")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_part_calls_the_handler_passed_last()
    {
        List<int> calls = [];
        IRenderedComponent<Host> cut = Render<Host>(p => p.Add(x => x.Type, typeof(Button)).Add(x => x.Passed, Handler(1)));
        cut.Render(p => p.Add(x => x.Passed, Handler(2)));

        await cut.Find("button").ClickAsync(new MouseEventArgs());

        Assert.Equal([2], calls);

        (string, object?)[] Handler(int number) => [("onclick", EventCallback.Factory.Create<MouseEventArgs>(this, () => calls.Add(number)))];
    }

    [Fact(DisplayName = "port: a part that gets another key is a new part")]
    [Trait("Requirement", "ADR16-11")]
    [Trait("Coverage", "release-readiness")]
    public void A_part_with_another_key_is_a_new_part()
    {
        IRenderedComponent<Host> cut = Render<Host>(p => p.Add(x => x.Type, typeof(Button)).Add(x => x.Key, "a"));
        Button first = cut.FindComponent<Button>().Instance;

        cut.Render(p => p.Add(x => x.Key, "a"));
        Assert.Same(first, cut.FindComponent<Button>().Instance);
        cut.Render(p => p.Add(x => x.Key, "b"));

        Assert.NotSame(first, cut.FindComponent<Button>().Instance);
        Assert.Equal("content", cut.Find("button").TextContent);
    }

    private static string Describe(Exception? exception, Type component)
    {
        Assert.NotNull(exception);
        return $"{exception.GetType().Name}: {exception.Message} <- {exception.InnerException?.GetType().Name}: {exception.InnerException?.Message}"
            .Replace(component.FullName!, "COMPONENT", StringComparison.Ordinal);
    }

    private sealed class Host : ComponentBase
    {
        [Parameter]
        public Type Type { get; set; } = typeof(Button);

        [Parameter]
        public (string Name, object? Value)[] Passed { get; set; } = [];

        [Parameter]
        public object? Key { get; set; }

        protected override void BuildRenderTree(RenderTreeBuilder builder)
        {
            builder.OpenComponent(0, Type);
            builder.SetKey(Key);
            foreach ((string name, object? value) in Passed)
            {
                builder.AddComponentParameter(1, name, value);
            }

            builder.AddComponentParameter(2, "ChildContent", s_content);
            builder.CloseComponent();
        }
    }

    /// <summary>A component as an app writes one: the framework assigns its parameters.</summary>
    private sealed class PlainComponent : ComponentBase
    {
        [Parameter]
        public bool Disabled { get; set; }

        [Parameter]
        public RenderFragment? ChildContent { get; set; }

        [Parameter(CaptureUnmatchedValues = true)]
        public IReadOnlyDictionary<string, object>? AdditionalAttributes { get; set; }

        protected override void BuildRenderTree(RenderTreeBuilder builder)
        {
            builder.OpenElement(0, "button");
            builder.AddMultipleAttributes(1, AdditionalAttributes);
            builder.AddAttribute(2, "disabled", Disabled);
            builder.AddContent(3, ChildContent);
            builder.CloseElement();
        }
    }
}
