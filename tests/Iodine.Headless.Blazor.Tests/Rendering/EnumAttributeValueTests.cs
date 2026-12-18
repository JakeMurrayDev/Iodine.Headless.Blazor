using System.Reflection;
using System.Runtime.CompilerServices;
using Iodine.Headless.Blazor.Rendering;

namespace Iodine.Headless.Blazor.Tests.Rendering;

/// <summary>
/// The value each enum member of a part's state renders as. Consumers' CSS selects on it
/// (<c>[data-instant="dismiss"]</c>), and the <c>*DataAttributes</c> constants hold only the attributes' names, so the values
/// are written out here. They are Base UI's. The two literal sets of the fields marked <see cref="MirroredFieldAttribute"/>,
/// which a part writes itself, are written out in <c>FloatingLiteralsTests</c> and <c>TabsLiteralsTests</c>.
/// </summary>
public sealed class EnumAttributeValueTests
{
    // One row per enum and attribute, whichever parts render it.
    public static TheoryData<string, string> Values { get; } = new()
    {
        { "Align", "data-align: Start=start Center=center End=end" },
        { "ImageLoadingStatus", "nothing" },
        { "MenuInstantType", "data-instant: Dismiss=dismiss Click=click Group=group TriggerChange=trigger-change" },
        { "Orientation", "data-orientation: Horizontal=horizontal Vertical=vertical" },
        { "PopoverInstantType", "data-instant: Click=click Dismiss=dismiss Focus=focus TriggerChange=trigger-change" },
        { "PreviewCardInstantType", "data-instant: Dismiss=dismiss Focus=focus" },
        { "ProgressStatus", "data-indeterminate: Indeterminate= data-progressing: Progressing= data-complete: Complete=" },
        { "SelectSide", "data-side: None=none Top=top Bottom=bottom Left=left Right=right InlineEnd=inline-end InlineStart=inline-start" },
        { "Side", "data-side: Top=top Bottom=bottom Left=left Right=right InlineEnd=inline-end InlineStart=inline-start" },
        { "Side", "data-popup-side: Top=top Bottom=bottom Left=left Right=right InlineEnd=inline-end InlineStart=inline-start" },
        { "SwipeDirection", "data-swipe-direction: Up=up Down=down Left=left Right=right" },
        { "TooltipInstantType", "data-instant: Delay=delay Focus=focus Dismiss=dismiss TrackingCursor=tracking-cursor" },
    };

    [Theory(DisplayName = "port: an enum field of a part's state renders the values written here")]
    [MemberData(nameof(Values))]
    [Trait("Requirement", "RND-DOM-03")]
    [Trait("Coverage", "release-readiness")]
    public void An_enum_field_renders_the_values_written_here(string type, string values)
    {
        Assert.Contains((type, values), RenderedValues());
    }

    [Fact(DisplayName = "port: every enum field a part renders has its values written here")]
    [Trait("Requirement", "RND-DOM-03")]
    [Trait("Coverage", "release-readiness")]
    public void Every_enum_field_a_part_renders_has_its_values_written_here()
    {
        Assert.Empty(RenderedValues().Except(Values.Select(row => row.Data)));
    }

    // What the parts render for each member of each enum field of their states, through each part's own mapping.
    private static IEnumerable<(string Type, string Values)> RenderedValues()
    {
        foreach (Type definition in typeof(PartBase<>).Assembly.GetTypes().Where(type => !type.IsAbstract && StateOf(type) is not null))
        {
            Type part = definition.IsGenericTypeDefinition ? definition.MakeGenericType([.. definition.GetGenericArguments().Select(_ => typeof(string))]) : definition;
            foreach (PropertyInfo field in StateOf(part)!.GetProperties())
            {
                Type type = Nullable.GetUnderlyingType(field.PropertyType) ?? field.PropertyType;
                if (type.IsEnum && !field.IsDefined(typeof(MirroredFieldAttribute)) && !field.IsDefined(typeof(NotProjectedAttribute)))
                {
                    yield return (type.Name, Describe(type, member => Render(part, field, member)));
                }
            }
        }
    }

    private static string Describe(Type type, Func<object, IEnumerable<AttributeEntry>> render)
    {
        IEnumerable<string> attributes = Enum.GetValues(type).Cast<object>()
            .SelectMany(member => render(member).Select(entry => (Member: member, Entry: entry)))
            .GroupBy(rendered => rendered.Entry.Name, rendered => $"{rendered.Member}={rendered.Entry.Value}")
            .Select(group => $"{group.Key}: {string.Join(' ', group)}");
        return string.Join(' ', attributes.DefaultIfEmpty("nothing"));
    }

    // The attributes of a state that holds this member and defaults, less those of the defaults' other fields.
    private static IEnumerable<AttributeEntry> Render(Type part, PropertyInfo field, object member)
    {
        Type state = field.DeclaringType!;
        object? mapping = part.GetProperties(BindingFlags.NonPublic | BindingFlags.Instance)
            .First(property => property.Name == "StateAttributesMapping")
            .GetValue(Activator.CreateInstance(part));
        MethodInfo project = typeof(IPartState<>).MakeGenericType(state).GetMethod("ProjectStateAttributes")!;
        object instance = RuntimeHelpers.GetUninitializedObject(state);
        field.SetValue(instance, member);
        AttributeList attributes = [];
        project.Invoke(instance, [mapping, new StateAttributeWriter(attributes)]);
        return attributes.Where(entry => entry.Name is not ("data-closed" or "data-index"));
    }

    private static Type? StateOf(Type part)
    {
        for (Type? type = part.BaseType; type is not null; type = type.BaseType)
        {
            if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(PartBase<>))
            {
                return type.GetGenericArguments()[0];
            }
        }

        return null;
    }
}
