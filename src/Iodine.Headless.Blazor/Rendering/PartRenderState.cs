using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Iodine.Headless.Blazor.Rendering;

// ADR 16 rule 8
/// <summary>
/// Defines what the render pipeline needs from the component that owns a render: the event receiver and the element slot.
/// </summary>
internal interface IPartHost : IHandleEvent, IElementOwner
{
    /// <summary>Gets the tag of the element the pipeline wraps around the host element.</summary>
    /// <value>The wrapper's tag name, or <see langword="null"/> for no wrapper.</value>
    string? HostWrapperTagName { get; }

    /// <summary>Stores the rendered element.</summary>
    /// <param name="element">The rendered element, or <see langword="null"/> when there is none.</param>
    void SetElement(ElementReference? element);

    // Issue 553 (ADR 04 Amendments 2026-12-20)
    /// <summary>Records that a substitute callback rendered the element this render, which the part attaches by its id.</summary>
    /// <param name="id">The id the callback received, or <see langword="null"/> when it received none.</param>
    /// <param name="root">
    /// What the renderer compares to keep the callback's root: its sequence, element name and key, or its component type, folded
    /// into one number; another number than the last render's is another element. 0 when the callback rendered no root.
    /// </param>
    void SetCallbackRoot(string? id, int root);

    /// <summary>Determines whether the consumer's handler for an event is rendered on the element this render.</summary>
    /// <param name="eventName">The event's attribute name in lowercase, such as <c>onclick</c>.</param>
    /// <returns><see langword="true"/> to render the consumer's handler; <see langword="false"/> to leave it off.</returns>
    bool ForwardsConsumerHandler(string eventName);

    /// <summary>Adjusts the merged attributes of this render before the element is emitted.</summary>
    /// <param name="attributes">The merged attributes, with <c>class</c>, <c>style</c> and the handlers already in place.</param>
    void FinishAttributes(AttributeList attributes);

    /// <summary>Renders the content that follows the host element, inside the pipeline's region.</summary>
    /// <param name="builder">The render tree builder of the owning component.</param>
    void BuildAfterElement(RenderTreeBuilder builder);

    /// <summary>Renders the content that precedes the host element, inside the pipeline's region.</summary>
    /// <param name="builder">The render tree builder of the owning component.</param>
    void BuildBeforeElement(RenderTreeBuilder builder);

    /// <summary>Adds the attributes of the element the pipeline wraps around the host element.</summary>
    /// <param name="attributes">The cleared list to add to.</param>
    void AddHostWrapperAttributes(AttributeList attributes);
}

// ADR 16 rules 2, 3, 5, 7; ADR 02 decision 3
/// <summary>Holds the per-instance state of the render pipeline.</summary>
/// <remarks>
/// Scratch buffers (attribute lists, scratch builder, component parameters) are rented from a thread-local
/// <see cref="RenderWorkspace"/> during each render pass so individual part instances stay lightweight. Only handler
/// slots, the class and style memo, and the cached element-capture delegate live on the instance.
/// </remarks>
internal sealed class PartRenderState : IDisposable
{
    private readonly IPartHost host;
    private List<HandlerSlot>? slots;
    private Action<ElementReference>? captureAction;
    private ClassStyleMemos? memos;

    public PartRenderState(IPartHost host)
    {
        this.host = host;
    }

    public bool HasSlots => slots is { Count: > 0 };

    public List<HandlerSlot>? Slots => slots;

    public Action<ElementReference> CaptureAction => captureAction ??= OnElementCaptured;

    /// <inheritdoc />
    public void Dispose()
    {
    }

    public string? MergeClass(string? substituteClass, string? consumerClass, string? functionClass, string? partClass)
    {
        if (memos is not null)
        {
            return memos.ClassMemo.Merge(substituteClass, consumerClass, functionClass, partClass);
        }

        bool hasSub = !string.IsNullOrEmpty(substituteClass);
        bool hasCon = !string.IsNullOrEmpty(consumerClass);
        bool hasFun = !string.IsNullOrEmpty(functionClass);
        bool hasPart = !string.IsNullOrEmpty(partClass);
        int count = (hasSub ? 1 : 0) + (hasCon ? 1 : 0) + (hasFun ? 1 : 0) + (hasPart ? 1 : 0);
        if (count == 0)
        {
            return null;
        }

        if (count == 1)
        {
            return hasSub ? substituteClass : hasCon ? consumerClass : hasFun ? functionClass : partClass;
        }

        memos = new ClassStyleMemos();
        return memos.ClassMemo.Merge(substituteClass, consumerClass, functionClass, partClass);
    }

    public string? MergeStyle(string? partStyle, string? consumerStyle, string? functionStyle, string? substituteStyle)
    {
        if (memos is not null)
        {
            return memos.StyleMemo.Merge(partStyle, consumerStyle, functionStyle, substituteStyle);
        }

        bool hasPart = !string.IsNullOrWhiteSpace(partStyle);
        bool hasCon = !string.IsNullOrWhiteSpace(consumerStyle);
        bool hasFun = !string.IsNullOrWhiteSpace(functionStyle);
        bool hasSub = !string.IsNullOrWhiteSpace(substituteStyle);
        int count = (hasPart ? 1 : 0) + (hasCon ? 1 : 0) + (hasFun ? 1 : 0) + (hasSub ? 1 : 0);
        if (count == 0)
        {
            return null;
        }

        if (count == 1)
        {
            return hasPart ? partStyle : hasCon ? consumerStyle : hasFun ? functionStyle : substituteStyle;
        }

        memos = new ClassStyleMemos();
        return memos.StyleMemo.Merge(partStyle, consumerStyle, functionStyle, substituteStyle);
    }

    public HandlerSlot GetOrAddSlot(string name)
    {
        List<HandlerSlot> list = slots ??= new List<HandlerSlot>(2);
        for (int i = 0; i < list.Count; i++)
        {
            if (string.Equals(list[i].Name, name, StringComparison.Ordinal))
            {
                return list[i];
            }
        }

        HandlerSlot slot = new(name);
        list.Add(slot);
        return slot;
    }

    public void ResetSlots()
    {
        if (slots is not { Count: > 0 } list)
        {
            return;
        }

        for (int i = 0; i < list.Count; i++)
        {
            list[i].Reset();
        }
    }

    // ADR 02 decision 3
    /// <summary>Creates the real handler for <paramref name="eventName"/>.</summary>
    /// <typeparam name="TArgs">The type of the event arguments.</typeparam>
    /// <param name="eventName">The event's attribute name; it is stored in lowercase.</param>
    /// <param name="handler">The part's own handler, which runs last.</param>
    /// <returns>
    /// One callback, created once, whose dispatch runs the substitute's and the consumer's handlers before
    /// <paramref name="handler"/>.
    /// </returns>
    /// <exception cref="ArgumentNullException">
    /// <paramref name="eventName"/> or <paramref name="handler"/> is <see langword="null"/>.
    /// </exception>
    /// <exception cref="ArgumentException"><paramref name="eventName"/> is empty.</exception>
    public EventCallback CreateHandler<TArgs>(string eventName, Func<TArgs, Task> handler)
        where TArgs : EventArgs
    {
        ArgumentException.ThrowIfNullOrEmpty(eventName);
        ArgumentNullException.ThrowIfNull(handler);
        string normalized = MergeProps.HandlerName(eventName);
        List<HandlerSlot> list = slots ??= new List<HandlerSlot>(2);
        TypedHandlerSlot<TArgs> typed = new(normalized, host, handler);
        for (int i = 0; i < list.Count; i++)
        {
            if (string.Equals(list[i].Name, normalized, StringComparison.Ordinal))
            {
                list[i] = typed;
                return typed.Typed;
            }
        }

        list.Add(typed);
        return typed.Typed;
    }

    /// <summary>
    /// Returns the chain callback for a slot with no typed part handler but more than one outer handler.
    /// </summary>
    /// <param name="slot">The handler slot.</param>
    /// <returns>The slot's pre-boxed chain callback value, created once per slot.</returns>
    public AttributeValue OuterChain(HandlerSlot slot)
    {
        if (!slot.Outer.HasDelegate)
        {
            slot.InitializeOuter(host);
        }

        return slot.OuterValue;
    }

    private void OnElementCaptured(ElementReference element) => host.SetElement(element);

    private sealed class ClassStyleMemos
    {
        public ClassMemo ClassMemo;
        public StyleMemo StyleMemo;
    }
}

/// <summary>
/// Holds the handlers of one event name across the three sources, refreshed each render and read at dispatch.
/// </summary>
internal class HandlerSlot(string name)
{
    public AttributeValue Substitute;

    public AttributeValue Consumer;

    public AttributeValue Part;

    /// <summary>Holds the callback that <see cref="PartRenderState.CreateHandler{TArgs}"/> made for this name, if any.</summary>
    public EventCallback Typed;

    /// <summary>Holds the pre-boxed attribute value of <see cref="Typed"/> so emitting it allocates nothing per render.</summary>
    public AttributeValue TypedValue;

    /// <summary>Holds the generic chain callback, made on first need.</summary>
    public EventCallback Outer;

    /// <summary>Holds the pre-boxed attribute value of <see cref="Outer"/> so emitting it allocates nothing per render.</summary>
    public AttributeValue OuterValue;

    /// <summary>Holds a value indicating whether the part added <see cref="Typed"/> this render.</summary>
    public bool TypedAdded;

    public string Name { get; } = name;

    public void Reset()
    {
        TypedAdded = false;
        Substitute = default;
        Consumer = default;
        Part = default;
    }

    public void InitializeOuter(IPartHost host)
    {
        EventCallback callback = new(host, new Func<EventArgs?, Task>(InvokeOuterAsync));
        Outer = callback;
        // IOD2005: pre-boxed once on first need so RenderTreeBuilder.AddAttribute does not box per render.
#pragma warning disable IOD2005
        OuterValue = new AttributeValue(callback, (object)callback);
#pragma warning restore IOD2005
    }

    private Task InvokeOuterAsync(EventArgs? args) => HandlerChain.InvokeAsync(args, Substitute, Consumer, Part);
}

/// <summary>
/// Specialized handler slot that invokes the part's typed handler directly without allocating a separate closure display class.
/// </summary>
/// <typeparam name="TArgs">The event argument type.</typeparam>
internal sealed class TypedHandlerSlot<TArgs> : HandlerSlot
    where TArgs : EventArgs
{
    private readonly Func<TArgs, Task> handler;

    public TypedHandlerSlot(string name, IPartHost host, Func<TArgs, Task> handler)
        : base(name)
    {
        this.handler = handler;
        EventCallback callback = new(host, new Func<TArgs, Task>(InvokeTypedAsync));
        Typed = callback;
        // IOD2005: pre-boxed once at creation so RenderTreeBuilder.AddAttribute does not box 32 B on every render.
#pragma warning disable IOD2005
        TypedValue = new AttributeValue(callback, (object)callback);
#pragma warning restore IOD2005
    }

    private Task InvokeTypedAsync(TArgs args) => HandlerChain.InvokeAsync(args, Substitute, Consumer, handler);
}

// ADR 16 rule 5
/// <summary>Holds the last inputs and output of the class merge, whose inputs are compared by reference.</summary>
internal struct ClassMemo
{
    private string? substitute;
    private string? consumer;
    private string? function;
    private string? part;
    private string? result;
    private bool primed;

    public string? Merge(string? substituteClass, string? consumerClass, string? functionClass, string? partClass)
    {
        if (primed
            && ReferenceEquals(substitute, substituteClass)
            && ReferenceEquals(consumer, consumerClass)
            && ReferenceEquals(function, functionClass)
            && ReferenceEquals(part, partClass))
        {
            return result;
        }

        substitute = substituteClass;
        consumer = consumerClass;
        function = functionClass;
        part = partClass;
        primed = true;
        result = Join(substituteClass, consumerClass, functionClass, partClass);
        return result;
    }

    // RND-DOM-14/15 and ADR 02 decision 2: substitute class, consumer string, consumer function, part classes.
    private static string? Join(string? a, string? b, string? c, string? d)
    {
        bool hasA = !string.IsNullOrEmpty(a);
        bool hasB = !string.IsNullOrEmpty(b);
        bool hasC = !string.IsNullOrEmpty(c);
        bool hasD = !string.IsNullOrEmpty(d);
        int count = (hasA ? 1 : 0) + (hasB ? 1 : 0) + (hasC ? 1 : 0) + (hasD ? 1 : 0);
        if (count == 0)
        {
            return null;
        }

        if (count == 1)
        {
            return hasA ? a : hasB ? b : hasC ? c : d;
        }

        int length = (count - 1)
            + (hasA ? a!.Length : 0)
            + (hasB ? b!.Length : 0)
            + (hasC ? c!.Length : 0)
            + (hasD ? d!.Length : 0);

        return string.Create(length, (a, b, c, d), static (dest, state) =>
        {
            int pos = 0;
            Write(dest, ref pos, state.a);
            Write(dest, ref pos, state.b);
            Write(dest, ref pos, state.c);
            Write(dest, ref pos, state.d);
        });
    }

    private static void Write(Span<char> dest, ref int pos, string? value)
    {
        if (string.IsNullOrEmpty(value))
        {
            return;
        }

        if (pos > 0)
        {
            dest[pos++] = ' ';
        }

        value.AsSpan().CopyTo(dest[pos..]);
        pos += value.Length;
    }
}

// ADR 16 rule 5
/// <summary>Holds the last inputs and output of the style merge, whose inputs are compared by reference.</summary>
internal struct StyleMemo
{
    private string? part;
    private string? consumer;
    private string? function;
    private string? substitute;
    private string? result;
    private bool primed;

    public string? Merge(string? partStyle, string? consumerStyle, string? functionStyle, string? substituteStyle)
    {
        if (primed
            && ReferenceEquals(part, partStyle)
            && ReferenceEquals(consumer, consumerStyle)
            && ReferenceEquals(function, functionStyle)
            && ReferenceEquals(substitute, substituteStyle))
        {
            return result;
        }

        part = partStyle;
        consumer = consumerStyle;
        function = functionStyle;
        substitute = substituteStyle;
        primed = true;
        // RND-DOM-16: part style, overridden by the consumer string, by the function, by the substitute; first-seen order kept.
        result = StyleDeclarations.MergeFour(partStyle, consumerStyle, functionStyle, substituteStyle);
        return result;
    }
}
