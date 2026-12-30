using System.Globalization;
using System.Reflection;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.RenderTree;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering.Consumers;

/// <summary>
/// A <see cref="StaticTree"/> in which one part, wherever it is, receives further parameters. Only the content that encloses
/// the part is a new fragment at each render, as it is for an app that passes the part a variable; all other content, the
/// part's own included, stays the compiler-cached fragment the render skip accepts.
/// </summary>
public sealed class PatchedTree : StaticTree
{
    private static readonly MethodInfo s_wrapTyped = typeof(PatchedTree).GetMethod(nameof(WrapTyped), BindingFlags.Instance | BindingFlags.NonPublic)!;

    /// <summary>Gets or sets the path of the part that receives <see cref="Given"/>, one of the keys of <see cref="Found"/>.</summary>
    [Parameter]
    public string? Path { get; set; }

    /// <summary>Gets or sets the parameters the part receives in place of those the tree gives it.</summary>
    [Parameter]
    public IReadOnlyDictionary<string, object?>? Given { get; set; }

    /// <summary>Gets or sets a value indicating whether the part is taken out of the tree instead.</summary>
    [Parameter]
    public bool Takes { get; set; }

    /// <summary>Gets the path of the last part that received <see cref="Given"/>.</summary>
    public string? Reached { get; private set; }

    /// <summary>Gets or sets where to list every component of the tree, by its path, with the parameters the tree gives it.</summary>
    [Parameter]
    public IDictionary<string, (Type Type, IReadOnlyDictionary<string, object?> Given)>? Found { get; set; }

    /// <inheritdoc />
    protected override void BuildRenderTree(RenderTreeBuilder builder) => Copy(base.BuildRenderTree, builder, string.Empty);

    private void Copy(RenderFragment source, RenderTreeBuilder builder, string path)
    {
        using RenderTreeBuilder scratch = new();
        source(scratch);
        ArrayRange<RenderTreeFrame> frames = scratch.GetFrames();
        int components = 0;
        for (int index = 0; index < frames.Count;)
        {
            index = Write(frames.Array, index, builder, path, ref components);
        }
    }

    // Writes the frame with everything in it, and returns the index of the frame after it.
    private int Write(RenderTreeFrame[] frames, int index, RenderTreeBuilder builder, string path, ref int components)
    {
        RenderTreeFrame frame = frames[index];
        int next = index + 1;
        switch (frame.FrameType)
        {
            case RenderTreeFrameType.Element:
                builder.OpenElement(frame.Sequence, frame.ElementName);
                builder.SetKey(frame.ElementKey);
                next = WriteTo(index + frame.ElementSubtreeLength, ref components);
                builder.CloseElement();
                break;
            case RenderTreeFrameType.Region:
                builder.OpenRegion(frame.Sequence);
                next = WriteTo(index + frame.RegionSubtreeLength, ref components);
                builder.CloseRegion();
                break;
            case RenderTreeFrameType.Component:
                WriteComponent(frames.AsSpan(index, frame.ComponentSubtreeLength), builder, string.Create(CultureInfo.InvariantCulture, $"{path}/{components++}"));
                next = index + frame.ComponentSubtreeLength;
                break;
            case RenderTreeFrameType.Attribute:
                builder.AddAttribute(frame.Sequence, frame);
                break;
            case RenderTreeFrameType.Text:
                builder.AddContent(frame.Sequence, frame.TextContent);
                break;
            case RenderTreeFrameType.Markup:
                builder.AddMarkupContent(frame.Sequence, frame.MarkupContent);
                break;
            default:
                throw new InvalidOperationException($"A static tree has no {frame.FrameType} frame.");
        }

        return next;

        int WriteTo(int end, ref int components)
        {
            int at = index + 1;
            while (at < end)
            {
                at = Write(frames, at, builder, path, ref components);
            }

            return at;
        }
    }

    private void WriteComponent(ReadOnlySpan<RenderTreeFrame> frames, RenderTreeBuilder builder, string path)
    {
        bool chosen = string.Equals(path, Path, StringComparison.Ordinal);
        if (chosen && Takes)
        {
            return;
        }

        IReadOnlyDictionary<string, object?>? given = chosen ? Given : null;
        Dictionary<string, object?> own = new(StringComparer.Ordinal);
        builder.OpenComponent(frames[0].Sequence, frames[0].ComponentType);
        builder.SetKey(frames[0].ComponentKey);
        foreach (ref readonly RenderTreeFrame attribute in frames[1..])
        {
            own[attribute.AttributeName] = attribute.AttributeValue;

            // A value the part is given replaces the default the tree gives it, and so does the mode of many values.
            string name = attribute.AttributeName;
            if (given is null || !(given.ContainsKey(name)
                || (name.StartsWith("Default", StringComparison.Ordinal) && (given.ContainsKey(name["Default".Length..]) || given.ContainsKey("Multiple")))))
            {
                string inner = $"{path}.{name}";
                bool encloses = Found is not null || Path?.StartsWith(inner + "/", StringComparison.Ordinal) == true;
                builder.AddComponentParameter(attribute.Sequence, name, encloses ? Wrap(attribute.AttributeValue, inner) : attribute.AttributeValue);
            }
        }

        if (given is not null)
        {
            Reached = path;
        }

        foreach ((string parameter, object? value) in given ?? new Dictionary<string, object?>(StringComparer.Ordinal))
        {
            builder.AddComponentParameter(int.MaxValue, parameter, value);
        }

        builder.CloseComponent();
        Found?.TryAdd(path, (frames[0].ComponentType, own));
    }

    private object Wrap(object value, string path) => value switch
    {
        RenderFragment content => (RenderFragment)(builder => Copy(content, builder, path)),
        Delegate when value.GetType() is { IsGenericType: true } type && type.GetGenericTypeDefinition() == typeof(RenderFragment<>) =>
            s_wrapTyped.MakeGenericMethod(type.GenericTypeArguments).Invoke(this, [value, path])!,
        _ => value,
    };

    private RenderFragment<TContext> WrapTyped<TContext>(RenderFragment<TContext> content, string path) =>
        context => builder => Copy(content(context), builder, path);
}
