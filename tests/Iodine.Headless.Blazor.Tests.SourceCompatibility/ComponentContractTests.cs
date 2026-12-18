using System.Collections;
using System.Globalization;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using ConsumerApp.Support;
using Iodine.Headless.Blazor;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;

namespace ConsumerApp;

/// <summary>
/// Records what a component promises in its attributes and property initializers, which neither <c>PublicAPI.Shipped.txt</c>
/// nor package validation reads: each parameter's default, the required ones, the cascaded type parameters and whether the
/// component takes unmatched attributes.
/// </summary>
public sealed class ComponentContractTests
{
    [Fact]
    public void Parameters_keep_their_defaults_and_attributes()
    {
        StringBuilder text = new();
        foreach (Type component in typeof(Button).Assembly.GetExportedTypes()
            .Where(type => typeof(IComponent).IsAssignableFrom(type))
            .OrderBy(type => type.Name, StringComparer.Ordinal))
        {
            Append(text, component);
        }

        Baseline.Verify("Components.txt", text.ToString());
    }

    /// <summary>
    /// C# <c>required</c> on a member makes every <c>new</c> that does not set it an error, and neither the public API files
    /// nor package validation reads it.
    /// </summary>
    [Fact]
    public void No_member_becomes_required()
    {
        IEnumerable<string> required = typeof(Button).Assembly.GetExportedTypes()
            .SelectMany(type => type.GetMembers(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                .Where(member => member.GetCustomAttribute<RequiredMemberAttribute>() is not null)
                .Select(member => $"{Name(type)}.{member.Name}\n"))
            .Order(StringComparer.Ordinal);

        Baseline.Verify("RequiredMembers.txt", string.Concat(required));
    }

    private static void Append(StringBuilder text, Type component)
    {
        string[] cascaded = [.. component.GetCustomAttributes<CascadingTypeParameterAttribute>().Select(attribute => attribute.Name)];
        PropertyInfo[] parameters = [.. component.GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(property => property.GetCustomAttribute<ParameterAttribute>() is not null)];
        bool takesUnmatched = parameters.Any(property => property.GetCustomAttribute<ParameterAttribute>()!.CaptureUnmatchedValues);

        text.Append(Name(component));
        text.Append(takesUnmatched ? string.Empty : " (unknown attributes throw)");
        text.Append(cascaded.Length > 0 ? $" (cascades {string.Join(", ", cascaded)})" : string.Empty);
        text.Append('\n');

        object? instance = component.IsAbstract ? null : Activator.CreateInstance(Close(component));
        foreach (PropertyInfo parameter in parameters
            .Where(property => property.DeclaringType == component)
            .OrderBy(property => property.Name, StringComparer.Ordinal))
        {
            text.Append(component.Name.Split('`')[0]).Append('.').Append(parameter.Name);
            text.Append(parameter.GetCustomAttribute<EditorRequiredAttribute>() is null ? string.Empty : " (required)");
            if (instance is not null && Format(instance.GetType().GetProperty(parameter.Name)!.GetValue(instance)) is { } value)
            {
                text.Append(" = ").Append(value);
            }

            text.Append('\n');
        }
    }

    // A default that needs a type argument to exist is the same for every one, so any that satisfies the constraints will do.
    private static Type Close(Type component) => component.IsGenericTypeDefinition
        ? component.MakeGenericType([.. component.GetGenericArguments().Select(argument => component == typeof(RenderElement<>) ? typeof(EmptyState) : typeof(string))])
        : component;

    private static string Name(Type type) => type.IsGenericTypeDefinition
        ? $"{type.Name.Split('`')[0]}<{string.Join(", ", type.GetGenericArguments().Select(argument => argument.Name))}>"
        : type.Name;

    private static string? Format(object? value) => value switch
    {
        null => null,
        string text => $"\"{text}\"",
        bool flag => flag ? "true" : "false",
        // A callback that is not set says nothing.
        _ when value.GetType() is { IsGenericType: true } type && type.GetGenericTypeDefinition() == typeof(EventCallback<>) => null,
        IEnumerable items => $"[{string.Join(", ", items.Cast<object?>().Select(Format))}]",
        IFormattable formattable => formattable.ToString(null, CultureInfo.InvariantCulture),
        _ => value.ToString(),
    };
}
