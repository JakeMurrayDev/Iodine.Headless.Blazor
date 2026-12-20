using System.Diagnostics.CodeAnalysis;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.RenderTree;

// BL0006: the frame rewrite reads the consumer fragment's frames through the public GetFrames() (ADR 02 decision 1).
// IOD2002 (the analyzers project; Microsoft's ASP0006 ships with Microsoft.AspNetCore.App, which this library does not
// reference, and would reject named constants) requires a constant sequence number. It is suppressed on Reemit alone,
// where the number is the consumer's own compiled one (ADR 16 rule 3).
#pragma warning disable BL0006

namespace Iodine.Headless.Blazor.Rendering;

// RND §6.1
/// <summary>Holds the inputs of one render of a part or <see cref="RenderElement{TState}"/>.</summary>
/// <typeparam name="TState">The type of the part's state record.</typeparam>
internal readonly struct RenderInputs<TState>
    where TState : class, IPartState<TState>
{
    public TState? State { get; init; }

    public StateAttributesMapping<TState>? Mapping { get; init; }

    public AttributeList? PartAttributes { get; init; }

    public IReadOnlyDictionary<string, object>? ConsumerAttributes { get; init; }

    public Func<TState, string?>? ClassValue { get; init; }

    public Func<TState, string?>? StyleValue { get; init; }

    public RenderFragment? Render { get; init; }

    public RenderFragment<RenderProps<TState>>? RenderFunction { get; init; }

    public RenderFragment? ChildContent { get; init; }

    public string DefaultTagName { get; init; }

    public bool Enabled { get; init; }

    // ADR 02 Amendments 2026-11-18 (Toast DP11, settled by the orchestrator 2026-11-18): the part renders only with content.
    public bool RequiresContent { get; init; }

    // ADR 04 Amendments 2026-12-03: the part's open state for its browser-side module, read from its own attributes.
    public Func<AttributeList, bool>? OpenMarker { get; init; }
}

// ADR 02 decision 4; RND-ALG-01/02/05/06/07/08; ADR 02 decision 1
/// <summary>Provides the one static function that every part renders through.</summary>
/// <remarks>
/// A render performs the state projection; the merge of part-supplied and consumer-supplied attributes, with class,
/// style and handlers treated specially; the class and style functions; and then emits the default element, the
/// substitute callback, or the frame rewrite of the substitute element.
/// </remarks>
internal static class RenderPipeline
{
    // Every sequence number the pipeline emits itself is one of these literals, never a counter or a calculation, so the
    // diff can match a render's frames with the last render's (ADR 16 rule 3). Frames re-emitted from the consumer's
    // fragment keep the consumer's numbers inside the children region, which is their own sequence space. The merged
    // attributes share one number, as Blazor's own attribute splatting does. A part's element takes its own capture at
    // CaptureSequence and a consumer's capture before the children at ConsumerCaptureSequence; a substitute component
    // has no capture of the part's, so its consumer captures take CaptureSequence. A capture after the children takes
    // TrailingCaptureSequence. Razor emits at most one capture per element or component, so a second one comes only from a
    // hand-written fragment; it repeats the literal, which is how the diff recognises a loop. What the part renders after
    // its element sits in the region at AfterElementSequence, its own sequence space (ADR 02 Amendments 2026-10-22); what it
    // renders before its element, in the region at BeforeElementSequence (ADR 02 Amendments 2026-10-27). Both regions are
    // emitted on every render, empty or not, so the host keeps its position among its siblings from render to render. A
    // part that opts into the host wrapper gets one element at HostWrapperSequence around the host's frames, between the
    // two regions, with its attributes at HostWrapperAttributeSequence; the host keeps HostSequence inside it.
    private const int HostSequence = 0;
    private const int AttributeSequence = 1;
    private const int CaptureSequence = 2;
    private const int ConsumerCaptureSequence = 3;
    private const int ChildrenSequence = 100;
    private const int TrailingCaptureSequence = 101;
    private const int AfterElementSequence = 102;
    private const int BeforeElementSequence = 103;
    private const int HostWrapperSequence = 104;
    private const int HostWrapperAttributeSequence = 105;
    private const string DirectivePrefix = "__internal_";
    private const string PreventDefaultPrefix = "__internal_preventDefault_";
    private const string StopPropagationPrefix = "__internal_stopPropagation_";

    /// <summary>Renders one part or <see cref="RenderElement{TState}"/> to <paramref name="builder"/>.</summary>
    /// <typeparam name="TState">The type of the part's state record.</typeparam>
    /// <param name="builder">The render tree builder of the owning component.</param>
    /// <param name="state">The per-instance pipeline state of the owning component.</param>
    /// <param name="host">The owning component, which receives events and the rendered element.</param>
    /// <param name="inputs">The inputs of this render.</param>
    /// <exception cref="InvalidOperationException">
    /// Both a substitute element and a substitute callback are supplied; the substitute element does not have exactly one
    /// root that is an element or a component; or an attribute is a Blazor event directive such as
    /// <c>@onclick:preventDefault</c>, which parts and substitutes do not support.
    /// </exception>
    /// <remarks>
    /// When <see cref="RenderInputs{TState}.Enabled"/> is <see langword="false"/>, nothing is rendered and the host's
    /// element is released. Otherwise the host's content before the element precedes it and its content after the element
    /// follows it, each in a region of its own; a host that opts into a wrapper gets one element around the host element
    /// between them.
    /// </remarks>
    public static void Render<TState>(RenderTreeBuilder builder, PartRenderState state, IPartHost host, in RenderInputs<TState> inputs)
        where TState : class, IPartState<TState>
    {
        RenderWorkspace workspace = RenderWorkspace.Rent();
        try
        {
            RenderCore(builder, state, workspace, host, in inputs);
        }
        finally
        {
            RenderWorkspace.Return(workspace);
        }
    }

    internal static void Render<TState>(RenderTreeBuilder builder, PartRenderState state, RenderWorkspace workspace, IPartHost host, in RenderInputs<TState> inputs)
        where TState : class, IPartState<TState>
    {
        RenderCore(builder, state, workspace, host, in inputs);
    }

    private static void RenderCore<TState>(RenderTreeBuilder builder, PartRenderState state, RenderWorkspace workspace, IPartHost host, in RenderInputs<TState> inputs)
        where TState : class, IPartState<TState>
    {
        // ADR 02 decision 1 (always on, ADR 02 Amendments 2026-10-20).
        if (inputs.Render is not null && inputs.RenderFunction is not null)
        {
            throw new InvalidOperationException(
                "Iodine: `Render` and `RenderFunction` are mutually exclusive. Supply the substitute element in `Render` or the substitute callback in `RenderFunction`, not both.");
        }

        if (!inputs.Enabled)
        {
            // RND-DOM-25: nothing rendered and no work done; the element handle is released.
            host.SetElement(null);
            return;
        }

        // ADR 02 Amendments 2026-11-18 (Toast DP11, TST-DOM-16, TST-DOM-19; settled by the orchestrator 2026-11-18): a part
        // that requires content and has none renders nothing, as when it is disabled, unless its substitute element brings
        // children of its own. A substitute callback is always rendered: only the callback knows what it returns.
        if (inputs.RequiresContent && inputs.ChildContent is null && inputs.RenderFunction is null && !Pass<TState>.SubstituteHasChildren(workspace, inputs.Render))
        {
            host.SetElement(null);
            return;
        }

        // ADR 02 Amendments 2026-10-27: the part's siblings before the element, on every path.
        builder.OpenRegion(BeforeElementSequence);
        host.BuildBeforeElement(builder);
        builder.CloseRegion();

        // ADR 02 Amendments 2026-10-27 (the host wrapper, settled by the orchestrator 2026-10-27): outside the host's frames
        // and inside the two regions, so the before and after content are the wrapper's siblings.
        string? wrapperTag = host.HostWrapperTagName;
        if (wrapperTag is not null)
        {
            builder.OpenElement(HostWrapperSequence, wrapperTag);
            AttributeList wrapperAttributes = workspace.HostWrapperAttributes;
            wrapperAttributes.Clear();
            host.AddHostWrapperAttributes(wrapperAttributes);
            foreach (AttributeEntry entry in wrapperAttributes.Span)
            {
                entry.Value.EmitTo(builder, HostWrapperAttributeSequence, entry.Name);
            }
        }

        Pass<TState> pass = new(builder, state, workspace, host, inputs);
        pass.Run();

        if (wrapperTag is not null)
        {
            builder.CloseElement();
        }

        // ADR 02 Amendments 2026-10-22 item 2: the part's siblings, after the element on every path.
        builder.OpenRegion(AfterElementSequence);
        host.BuildAfterElement(builder);
        builder.CloseRegion();
    }

    /// <summary>Holds the locals of one render.</summary>
    /// <typeparam name="TState">The type of the part's state record.</typeparam>
    /// <remarks>It is a struct so the pipeline allocates nothing of its own per render.</remarks>
    private ref struct Pass<TState>(RenderTreeBuilder builder, PartRenderState state, RenderWorkspace workspace, IPartHost host, in RenderInputs<TState> inputs)
        where TState : class, IPartState<TState>
    {
        private readonly RenderTreeBuilder builder = builder;
        private readonly PartRenderState state = state;
        private readonly RenderWorkspace workspace = workspace;
        private readonly IPartHost host = host;
        private readonly RenderInputs<TState> inputs = inputs;
        private readonly AttributeList merged = workspace.Merged;
        private string? partClass;
        private string? partStyle;
        private string? consumerClass;
        private string? consumerStyle;
        private string? substituteClass;
        private string? substituteStyle;
        private bool? markedOpen;

        public void Run()
        {
            state.ResetSlots();
            merged.Clear();
            if (workspace.HasComponentParameters)
            {
                workspace.ComponentParameters.Clear();
            }

            // RND §2.1 rows 1–2: state data attributes, then part-supplied, then consumer-supplied attributes.
            inputs.State?.ProjectStateAttributes(inputs.Mapping, new StateAttributeWriter(merged));
            MergePartAttributes();
            // ADR 04 Amendments 2026-12-03: the part's own open state, before a consumer attribute can override it.
            markedOpen = inputs.OpenMarker?.Invoke(merged);
            MergeConsumerAttributes();

            // Rows 3–4: the class and style functions of state.
            string? classFunction = inputs.State is not null ? inputs.ClassValue?.Invoke(inputs.State) : null;
            string? styleFunction = inputs.State is not null ? inputs.StyleValue?.Invoke(inputs.State) : null;

            if (inputs.RenderFunction is not null)
            {
                Finish(classFunction, styleFunction);
                EmitCallback();
                return;
            }

            if (inputs.Render is null)
            {
                Finish(classFunction, styleFunction);
                EmitDefaultElement();
                return;
            }

            // Row 5: the substitute element's own attributes win; its children replace the part's.
            RenderTreeBuilder scratch = workspace.Scratch;
            scratch.Clear();
            inputs.Render(scratch);
            ArrayRange<RenderTreeFrame> frames = scratch.GetFrames();
            int rootIndex = FindRoot(frames);
            ref RenderTreeFrame root = ref frames.Array[rootIndex];
            switch (root.FrameType)
            {
                case RenderTreeFrameType.Element:
                    int childrenStart = MergeSubstituteElementAttributes(frames, rootIndex);
                    Finish(classFunction, styleFunction);
                    EmitSubstituteElement(frames, rootIndex, childrenStart);
                    break;
                case RenderTreeFrameType.Component:
                    int captureStart = MergeSubstituteComponentParameters(frames, rootIndex);
                    Finish(classFunction, styleFunction);
                    EmitSubstituteComponent(frames, rootIndex, captureStart);
                    break;
                case RenderTreeFrameType.Markup:
                    if (!MarkupRootParser.TryParse(root.MarkupContent, out MarkupRootParser.Root parsed, out string reason))
                    {
                        throw InvalidRoot($"a markup block that could not be read as one element ({reason})");
                    }

                    MergeSubstituteMarkupAttributes(parsed);
                    Finish(classFunction, styleFunction);
                    EmitSubstituteMarkup(parsed);
                    break;
                default:
                    throw InvalidRoot($"a {root.FrameType} frame");
            }
        }

        // Whether the substitute element's root brings children of its own: an element with a child frame that renders
        // something, a markup root with inner markup, or a component given its own ChildContent. The substitute is rendered
        // into the scratch builder here and again by the pass, only for a part that requires content and has none.
        public static bool SubstituteHasChildren(RenderWorkspace workspace, RenderFragment? render)
        {
            if (render is null)
            {
                return false;
            }

            RenderTreeBuilder scratch = workspace.Scratch;
            scratch.Clear();
            render(scratch);
            ArrayRange<RenderTreeFrame> frames = scratch.GetFrames();
            int rootIndex = FindRoot(frames);
            ref RenderTreeFrame root = ref frames.Array[rootIndex];
            switch (root.FrameType)
            {
                case RenderTreeFrameType.Element:
                    int end = rootIndex + root.ElementSubtreeLength;
                    for (int i = rootIndex + 1; i < end; i += SubtreeLength(in frames.Array[i]))
                    {
                        ref RenderTreeFrame frame = ref frames.Array[i];
                        switch (frame.FrameType)
                        {
                            case RenderTreeFrameType.Attribute:
                            case RenderTreeFrameType.ElementReferenceCapture:
                            case RenderTreeFrameType.NamedEvent:
                                break;
                            case RenderTreeFrameType.Text when string.IsNullOrEmpty(frame.TextContent):
                            case RenderTreeFrameType.Markup when string.IsNullOrEmpty(frame.MarkupContent):
                                break;
                            default:
                                return true;
                        }
                    }

                    return false;
                case RenderTreeFrameType.Markup:
                    return !MarkupRootParser.TryParse(root.MarkupContent, out MarkupRootParser.Root parsed, out _) || !string.IsNullOrEmpty(parsed.InnerMarkup);
                case RenderTreeFrameType.Component:
                    int componentEnd = rootIndex + root.ComponentSubtreeLength;
                    for (int i = rootIndex + 1; i < componentEnd; i += SubtreeLength(in frames.Array[i]))
                    {
                        ref RenderTreeFrame frame = ref frames.Array[i];
                        if (frame.FrameType == RenderTreeFrameType.Attribute && string.Equals(frame.AttributeName, "ChildContent", StringComparison.Ordinal))
                        {
                            return true;
                        }
                    }

                    return false;
                default:
                    // Not a root the pass can read: the pass throws its error.
                    return true;
            }
        }

        private void MergePartAttributes()
        {
            if (inputs.PartAttributes is null)
            {
                return;
            }

            foreach (AttributeEntry entry in inputs.PartAttributes.Span)
            {
                if (IsClass(entry.Name))
                {
                    partClass = AsString(entry.Value);
                }
                else if (IsStyle(entry.Name))
                {
                    partStyle = AsString(entry.Value);
                }
                else if (MergeProps.IsHandler(entry.Name, entry.Value))
                {
                    HandlerSlot slot = state.GetOrAddSlot(MergeProps.HandlerName(entry.Name));
                    // Issue 87: the created handler is on the element only in a render that adds it. Issue 57: a callback the
                    // part adds under an event name it created a handler for is that handler (the rule CreateHandler states),
                    // so it is recognised without comparing it; Blazor's EventCallback has only Equals(object), which boxed.
                    if (slot.Typed.HasDelegate && entry.Value.TryGetValue(out EventCallback _))
                    {
                        slot.TypedAdded = true;
                    }
                    else
                    {
                        slot.Part = entry.Value;
                    }
                }
                else
                {
                    merged.Set(entry.Name, entry.Value);
                }
            }
        }

        private void MergeConsumerAttributes()
        {
            IReadOnlyDictionary<string, object>? consumer = inputs.ConsumerAttributes;
            if (consumer is null)
            {
                return;
            }

            if (consumer is UnmatchedAttributesBag bag)
            {
                ReadOnlySpan<KeyValuePair<string, object>> entries = bag.Span;
                for (int i = 0; i < entries.Length; i++)
                {
                    MergeConsumerEntry(entries[i].Key, entries[i].Value);
                }

                return;
            }

            if (consumer is Dictionary<string, object> dict)
            {
                foreach (KeyValuePair<string, object> pair in dict)
                {
                    MergeConsumerEntry(pair.Key, pair.Value);
                }

                return;
            }

            foreach (KeyValuePair<string, object> pair in consumer)
            {
                MergeConsumerEntry(pair.Key, pair.Value);
            }
        }

        private void MergeConsumerEntry(string key, object? rawValue)
        {
            ThrowIfDirective(key, "the part");
            if (IsClass(key))
            {
                consumerClass = rawValue as string ?? rawValue?.ToString();
            }
            else if (IsStyle(key))
            {
                consumerStyle = rawValue as string ?? rawValue?.ToString();
            }
            else
            {
                AttributeValue value = AttributeValue.FromObject(rawValue);
                if (!value.HasValue)
                {
                    return;
                }

                if (MergeProps.IsHandler(key, value))
                {
                    // ADR 02 Amendments 2026-10-21: the part may leave a consumer handler off the element.
                    string name = MergeProps.HandlerName(key);
                    if (host.ForwardsConsumerHandler(name))
                    {
                        state.GetOrAddSlot(name).Consumer = value;
                    }
                }
                else
                {
                    merged.Set(key, value);
                }
            }
        }

        // Returns the index of the first child frame of the root element.
        private int MergeSubstituteElementAttributes(ArrayRange<RenderTreeFrame> frames, int rootIndex)
        {
            int end = rootIndex + frames.Array[rootIndex].ElementSubtreeLength;
            int i = rootIndex + 1;
            for (; i < end && frames.Array[i].FrameType == RenderTreeFrameType.Attribute; i++)
            {
                ref RenderTreeFrame frame = ref frames.Array[i];
                ThrowIfDirective(frame.AttributeName, "a substitute element");
                MergeSubstituteAttribute(frame.AttributeName, AttributeValue.FromFrameValue(frame.AttributeValue));
            }

            return i;
        }

        private void MergeSubstituteMarkupAttributes(in MarkupRootParser.Root parsed)
        {
            foreach (KeyValuePair<string, string> attribute in parsed.Attributes)
            {
                MergeSubstituteAttribute(attribute.Key, new AttributeValue(attribute.Value));
            }
        }

        private void MergeSubstituteAttribute(string name, AttributeValue value)
        {
            if (IsClass(name))
            {
                substituteClass = AsString(value);
            }
            else if (IsStyle(name))
            {
                substituteStyle = AsString(value);
            }
            else if (MergeProps.IsHandler(name, value))
            {
                state.GetOrAddSlot(MergeProps.HandlerName(name)).Substitute = value;
            }
            else
            {
                merged.Set(name, value);
            }
        }

        // A component root's parameters are kept as the objects Razor passed (a typed parameter must survive); only
        // class, style and the DOM handlers the component does not declare take part in the merge (design point 14.8 of
        // M3 track 4: a declared `On*` callback stays typed). Returns the index of the first non-parameter child frame.
        [UnconditionalSuppressMessage("Trimming", "IL2072", Justification = "The component type comes from the consumer's own OpenComponent<T> call in the scratch render, which already preserved its members.")]
        private int MergeSubstituteComponentParameters(ArrayRange<RenderTreeFrame> frames, int rootIndex)
        {
            Type componentType = frames.Array[rootIndex].ComponentType;
            int end = rootIndex + frames.Array[rootIndex].ComponentSubtreeLength;
            int i = rootIndex + 1;
            for (; i < end && frames.Array[i].FrameType == RenderTreeFrameType.Attribute; i++)
            {
                ref RenderTreeFrame frame = ref frames.Array[i];
                string name = frame.AttributeName;
                ThrowIfDirective(name, "a substitute component");
                if (IsClass(name))
                {
                    substituteClass = frame.AttributeValue as string;
                }
                else if (IsStyle(name))
                {
                    substituteStyle = frame.AttributeValue as string;
                }
                else
                {
                    AttributeValue value = AttributeValue.FromObject(frame.AttributeValue);
                    if (MergeProps.IsHandler(name, value) && !SubstituteParameters.Declares(componentType, name))
                    {
                        state.GetOrAddSlot(MergeProps.HandlerName(name)).Substitute = value;
                    }
                    else
                    {
                        workspace.ComponentParameters.Add(new KeyValuePair<string, object?>(name, frame.AttributeValue));
                    }
                }
            }

            return i;
        }

        // Rows 3–5 for class and style (memoized, ADR 16 rule 5), then one real handler per event (ADR 02 decision 3).
        private void Finish(string? classFunction, string? styleFunction)
        {
            string? cls = state.MergeClass(substituteClass, consumerClass, classFunction, partClass);
            if (cls is not null)
            {
                merged.Set(MergeProps.ClassAttribute, cls);
            }

            string? style = state.MergeStyle(partStyle, consumerStyle, styleFunction, substituteStyle);
            if (style is not null)
            {
                merged.Set(MergeProps.StyleAttribute, style);
            }

            if (state.Slots is { Count: > 0 } slots)
            {
                for (int i = 0; i < slots.Count; i++)
                {
                    HandlerSlot slot = slots[i];
                    if (slot.TypedAdded)
                    {
                        // The part's own handler, added this render (issue 87): its callback is the real one and runs the chain
                        // itself. A created handler the part did not add is left off, so the event reaches C# only when the
                        // part asks for it (ADR 16 rule 6).
                        merged.Set(slot.Name, slot.TypedValue);
                        continue;
                    }

                    int count = (slot.Substitute.IsHandler ? 1 : 0) + (slot.Consumer.IsHandler ? 1 : 0) + (slot.Part.IsHandler ? 1 : 0);
                    if (count == 0)
                    {
                        merged.Remove(slot.Name);
                    }
                    else if (count == 1)
                    {
                        merged.Set(slot.Name, slot.Substitute.IsHandler ? slot.Substitute : slot.Consumer.IsHandler ? slot.Consumer : slot.Part);
                    }
                    else
                    {
                        merged.Set(slot.Name, state.OuterChain(slot));
                    }
                }
            }

            // ADR 02 Amendments 2026-10-21: the part's last word on its own values (the handed-over style).
            host.FinishAttributes(merged);
            if (markedOpen is { } open)
            {
                // A substitute component's own parameters win over the merged attributes (EmitSubstituteComponent), so the
                // state the element shows counts them; the list is empty on every other path.
                if (workspace.HasComponentParameters)
                {
                    List<KeyValuePair<string, object?>> own = workspace.ComponentParameters;
                    for (int i = 0; i < own.Count; i++)
                    {
                        merged.Set(own[i].Key, AttributeValue.FromObject(own[i].Value));
                    }
                }

                IReadOnlyDictionary<string, object>? consumer = inputs.ConsumerAttributes;
                bool consumerMarked = consumer is not null
                    && (consumer.ContainsKey(TransitionsOpenMarker.Overridden) || consumer.ContainsKey(TransitionsOpenMarker.Open));
                TransitionsOpenMarker.Write(merged, open, inputs.OpenMarker!(merged), consumerMarked);
            }
        }

        private readonly void EmitDefaultElement()
        {
            string tag = inputs.DefaultTagName;
            builder.OpenElement(HostSequence, tag);
            if (tag == "button" && !merged.Contains("type"))
            {
                builder.AddAttribute(AttributeSequence, "type", "button");
            }
            else if (tag == "img" && !merged.Contains("alt"))
            {
                builder.AddAttribute(AttributeSequence, "alt", string.Empty);
            }

            EmitMergedAttributes();
            builder.AddElementReferenceCapture(CaptureSequence, state.CaptureAction);
            builder.AddContent(ChildrenSequence, inputs.ChildContent);
            builder.CloseElement();
        }

        private readonly void EmitCallback()
        {
            RenderProps<TState> props = new(merged.ToDictionary(), inputs.State!, inputs.ChildContent);
            int start = builder.GetFrames().Count;
            builder.AddContent(HostSequence, inputs.RenderFunction, props);

            // Issue 553: the part learns which element the callback rendered, so the handles attached by its id follow a new one.
            string? id = merged.TryGetValue("id", out AttributeValue value) && value.TryGetValue(out string landed) ? landed : null;
            host.SetCallbackRoot(id, CallbackRoot(builder.GetFrames(), start));
        }

        // The renderer keeps an element whose frame has the same sequence, name and key as the last render's, in the same
        // regions, and a component of the same type; anything else is a new one. Those are folded into one number.
        private static int CallbackRoot(ArrayRange<RenderTreeFrame> frames, int start)
        {
            int end = start < frames.Count && frames.Array[start].FrameType == RenderTreeFrameType.Region
                ? start + frames.Array[start].RegionSubtreeLength
                : start;
            int root = 17;
            for (int i = start + 1; i < end; i++)
            {
                ref RenderTreeFrame frame = ref frames.Array[i];
                switch (frame.FrameType)
                {
                    case RenderTreeFrameType.Region:
                        root = (root * 31) + frame.Sequence;
                        break;
                    case RenderTreeFrameType.Element:
                        root = (((((root * 31) + frame.Sequence) * 31) + StringComparer.Ordinal.GetHashCode(frame.ElementName)) * 31) + (frame.ElementKey?.GetHashCode() ?? 0);
                        return root == 0 ? 1 : root;
                    case RenderTreeFrameType.Component:
                        root = (((((root * 31) + frame.Sequence) * 31) + frame.ComponentType.GetHashCode()) * 31) + (frame.ComponentKey?.GetHashCode() ?? 0);
                        return root == 0 ? 1 : root;
                    default:
                        break;
                }
            }

            return 0;
        }

        private readonly void EmitSubstituteElement(ArrayRange<RenderTreeFrame> frames, int rootIndex, int childrenStart)
        {
            ref RenderTreeFrame root = ref frames.Array[rootIndex];
            int end = rootIndex + root.ElementSubtreeLength;
            builder.OpenElement(HostSequence, root.ElementName);
            builder.SetKey(root.ElementKey);
            EmitMergedAttributes();
            builder.AddElementReferenceCapture(CaptureSequence, state.CaptureAction);

            bool regionOpen = false;
            bool hasChildren = false;
            for (int i = childrenStart; i < end; i += SubtreeLength(in frames.Array[i]))
            {
                ref RenderTreeFrame frame = ref frames.Array[i];
                switch (frame.FrameType)
                {
                    case RenderTreeFrameType.ElementReferenceCapture:
                        CloseChildrenRegion(ref regionOpen);
                        if (hasChildren)
                        {
                            builder.AddElementReferenceCapture(TrailingCaptureSequence, frame.ElementReferenceCaptureAction);
                        }
                        else
                        {
                            builder.AddElementReferenceCapture(ConsumerCaptureSequence, frame.ElementReferenceCaptureAction);
                        }

                        break;
                    case RenderTreeFrameType.NamedEvent:
                        CloseChildrenRegion(ref regionOpen);
                        builder.AddNamedEvent(frame.NamedEventType, frame.NamedEventAssignedName);
                        break;
                    case RenderTreeFrameType.Attribute:
                        break;
                    default:
                        if (!regionOpen)
                        {
                            builder.OpenRegion(ChildrenSequence);
                            regionOpen = true;
                        }

                        hasChildren = true;
                        Reemit(frames, i);
                        break;
                }
            }

            if (regionOpen)
            {
                builder.CloseRegion();
            }

            if (!hasChildren)
            {
                builder.AddContent(ChildrenSequence, inputs.ChildContent);
            }

            builder.CloseElement();
        }

        private readonly void CloseChildrenRegion(ref bool regionOpen)
        {
            if (regionOpen)
            {
                builder.CloseRegion();
                regionOpen = false;
            }
        }

        private readonly void EmitSubstituteMarkup(in MarkupRootParser.Root parsed)
        {
            builder.OpenElement(HostSequence, parsed.TagName);
            EmitMergedAttributes();
            builder.AddElementReferenceCapture(CaptureSequence, state.CaptureAction);
            if (parsed.InnerMarkup is null)
            {
                // A void or self-closed element takes no children.
            }
            else if (parsed.InnerMarkup.Length > 0)
            {
                builder.OpenRegion(ChildrenSequence);
                builder.AddMarkupContent(0, parsed.InnerMarkup);
                builder.CloseRegion();
            }
            else
            {
                builder.AddContent(ChildrenSequence, inputs.ChildContent);
            }

            builder.CloseElement();
        }

        [UnconditionalSuppressMessage("Trimming", "IL2072", Justification = "The component type comes from the consumer's own OpenComponent<T> call in the scratch render, which already preserved its members.")]
        private readonly void EmitSubstituteComponent(ArrayRange<RenderTreeFrame> frames, int rootIndex, int captureStart)
        {
            ref RenderTreeFrame root = ref frames.Array[rootIndex];
            int end = rootIndex + root.ComponentSubtreeLength;
            host.SetElement(null);
            builder.OpenComponent(HostSequence, root.ComponentType);
            builder.SetKey(root.ComponentKey);

            List<KeyValuePair<string, object?>> own = workspace.ComponentParameters;
            bool hasOwnChildContent = false;
            foreach (AttributeEntry entry in merged.Span)
            {
                if (!ContainsName(own, entry.Name))
                {
                    builder.AddComponentParameter(AttributeSequence, entry.Name, entry.Value.ToObject());
                }
            }

            for (int i = 0; i < own.Count; i++)
            {
                builder.AddComponentParameter(AttributeSequence, own[i].Key, own[i].Value);
                hasOwnChildContent |= string.Equals(own[i].Key, "ChildContent", StringComparison.Ordinal);
            }

            if (!hasOwnChildContent && inputs.ChildContent is not null)
            {
                builder.AddComponentParameter(AttributeSequence, "ChildContent", inputs.ChildContent);
            }

            for (int i = captureStart; i < end; i += SubtreeLength(in frames.Array[i]))
            {
                ref RenderTreeFrame frame = ref frames.Array[i];
                switch (frame.FrameType)
                {
                    case RenderTreeFrameType.ComponentReferenceCapture:
                        builder.AddComponentReferenceCapture(CaptureSequence, frame.ComponentReferenceCaptureAction);
                        break;
                    case RenderTreeFrameType.ComponentRenderMode:
                        builder.AddComponentRenderMode(frame.ComponentRenderMode);
                        break;
                }
            }

            builder.CloseComponent();
        }

        private readonly void EmitMergedAttributes()
        {
            foreach (AttributeEntry entry in merged.Span)
            {
                entry.Value.EmitTo(builder, AttributeSequence, entry.Name);
            }
        }

        // Re-emits one frame and its subtree verbatim, with its original sequence numbers (ADR 16 rule 3).
#pragma warning disable IOD2002
        [UnconditionalSuppressMessage("Trimming", "IL2072", Justification = "The component type comes from the consumer's own OpenComponent<T> call in the scratch render, which already preserved its members.")]
        private readonly void Reemit(ArrayRange<RenderTreeFrame> frames, int index)
        {
            ref RenderTreeFrame frame = ref frames.Array[index];
            switch (frame.FrameType)
            {
                case RenderTreeFrameType.Text:
                    builder.AddContent(frame.Sequence, frame.TextContent);
                    break;
                case RenderTreeFrameType.Markup:
                    builder.AddMarkupContent(frame.Sequence, frame.MarkupContent);
                    break;
                case RenderTreeFrameType.Region:
                    {
                        int end = index + frame.RegionSubtreeLength;
                        builder.OpenRegion(frame.Sequence);
                        for (int i = index + 1; i < end; i += SubtreeLength(in frames.Array[i]))
                        {
                            Reemit(frames, i);
                        }

                        builder.CloseRegion();
                        break;
                    }

                case RenderTreeFrameType.Element:
                    {
                        int end = index + frame.ElementSubtreeLength;
                        builder.OpenElement(frame.Sequence, frame.ElementName);
                        builder.SetKey(frame.ElementKey);
                        int i = index + 1;
                        for (; i < end && frames.Array[i].FrameType == RenderTreeFrameType.Attribute; i++)
                        {
                            builder.AddAttribute(frames.Array[i].Sequence, frames.Array[i]);
                        }

                        for (; i < end; i += SubtreeLength(in frames.Array[i]))
                        {
                            Reemit(frames, i);
                        }

                        builder.CloseElement();
                        break;
                    }

                case RenderTreeFrameType.Component:
                    {
                        int end = index + frame.ComponentSubtreeLength;
                        builder.OpenComponent(frame.Sequence, frame.ComponentType);
                        builder.SetKey(frame.ComponentKey);
                        for (int i = index + 1; i < end; i += SubtreeLength(in frames.Array[i]))
                        {
                            ref RenderTreeFrame child = ref frames.Array[i];
                            switch (child.FrameType)
                            {
                                case RenderTreeFrameType.Attribute:
                                    builder.AddAttribute(child.Sequence, child);
                                    break;
                                case RenderTreeFrameType.ComponentReferenceCapture:
                                    builder.AddComponentReferenceCapture(child.Sequence, child.ComponentReferenceCaptureAction);
                                    break;
                                case RenderTreeFrameType.ComponentRenderMode:
                                    builder.AddComponentRenderMode(child.ComponentRenderMode);
                                    break;
                            }
                        }

                        builder.CloseComponent();
                        break;
                    }

                case RenderTreeFrameType.ElementReferenceCapture:
                    builder.AddElementReferenceCapture(frame.Sequence, frame.ElementReferenceCaptureAction);
                    break;
                case RenderTreeFrameType.NamedEvent:
                    builder.AddNamedEvent(frame.NamedEventType, frame.NamedEventAssignedName);
                    break;
            }
        }
#pragma warning restore IOD2002

        // The single root of the fragment: whitespace-only text is skipped and a lone region is looked into (RND-EDGE-03).
        private static int FindRoot(ArrayRange<RenderTreeFrame> frames)
        {
            int start = 0;
            int end = frames.Count;
            while (true)
            {
                int rootIndex = -1;
                for (int i = start; i < end; i += SubtreeLength(in frames.Array[i]))
                {
                    ref RenderTreeFrame frame = ref frames.Array[i];
                    if ((frame.FrameType == RenderTreeFrameType.Text && string.IsNullOrWhiteSpace(frame.TextContent))
                        || (frame.FrameType == RenderTreeFrameType.Markup && string.IsNullOrWhiteSpace(frame.MarkupContent)))
                    {
                        continue;
                    }

                    if (rootIndex >= 0)
                    {
                        throw InvalidRoot("more than one root");
                    }

                    rootIndex = i;
                }

                if (rootIndex < 0)
                {
                    throw InvalidRoot("nothing");
                }

                if (frames.Array[rootIndex].FrameType != RenderTreeFrameType.Region)
                {
                    return rootIndex;
                }

                start = rootIndex + 1;
                end = rootIndex + frames.Array[rootIndex].RegionSubtreeLength;
            }
        }

        private static int SubtreeLength(in RenderTreeFrame frame)
        {
            return frame.FrameType switch
            {
                RenderTreeFrameType.Element => frame.ElementSubtreeLength,
                RenderTreeFrameType.Component => frame.ComponentSubtreeLength,
                RenderTreeFrameType.Region => frame.RegionSubtreeLength,
                _ => 1,
            };
        }

        private static bool ContainsName(List<KeyValuePair<string, object?>> parameters, string name)
        {
            for (int i = 0; i < parameters.Count; i++)
            {
                if (string.Equals(parameters[i].Key, name, StringComparison.Ordinal))
                {
                    return true;
                }
            }

            return false;
        }

        private static bool IsClass(string name) => string.Equals(name, MergeProps.ClassAttribute, StringComparison.OrdinalIgnoreCase);

        private static bool IsStyle(string name) => string.Equals(name, MergeProps.StyleAttribute, StringComparison.OrdinalIgnoreCase);

        private static string? AsString(in AttributeValue value) => value.TryGetValue(out string text) ? text : null;

        // RND-EDGE-03
        private static InvalidOperationException InvalidRoot(string what)
        {
            return new InvalidOperationException(
                $"Iodine: the `Render` fragment must have exactly one root that is an element or a component, because that root is re-emitted with the part's merged attributes in place of the default element. It rendered {what}.");
        }

        // ADR 04 Amendments 2026-10-18 item 3: Blazor's event directives are applied after the library's JavaScript
        // listeners have run and cannot be seen by them, so they are rejected on parts and on substitute elements.
        private static void ThrowIfDirective(string name, string where)
        {
            if (!name.StartsWith(DirectivePrefix, StringComparison.Ordinal))
            {
                return;
            }

            // ADR 04 Amendments 2026-10-18 item 3, always on (2026-10-20).
            string directive = name.StartsWith(PreventDefaultPrefix, StringComparison.Ordinal)
                ? $"@{name[PreventDefaultPrefix.Length..]}:preventDefault"
                : name.StartsWith(StopPropagationPrefix, StringComparison.Ordinal)
                    ? $"@{name[StopPropagationPrefix.Length..]}:stopPropagation"
                    : name;
            throw new InvalidOperationException(
                $"Iodine: `{directive}` is not supported on {where}. Blazor applies event directives after the library's JavaScript listeners have run, so they cannot take part in its dispatch. Call `e.PreventPartHandler()` from a C# handler to stop the part's handler, or call `preventDefault()` from a JavaScript listener on the element to cancel the browser default.");
        }
    }
}
