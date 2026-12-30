using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// Base UI's NumberField.Input (number-field/input/NumberFieldInput.tsx:114-130); the contract is docs/components/number-field.md
// §3.6 and §5.3. A text input (NUM-DOM-08, NUM-ARIA-01): the labelable control id (NUM-DOM-09), the display text, the
// inputmode of NUM-STA-19, autocomplete, autocorrect and spellcheck off, the root's required, disabled and read-only states,
// `aria-roledescription` (a consumer value wins at the merge, NUM-API-22), never `name` (NUM-DOM-18).
// - The `number-field` module (6a, design point 2 (b), settled by the orchestrator 2026-11-18) owns the input's `value` from
//   attach (C# → JS, design point 7 (a)): C# renders the first text, then sends the text with the echoed revision. Focus and
//   blur reach the root as the module's reports (ADR 04 Amendments 2026-10-18 item 1). The consumer's `onfocus` and `onblur`
//   are declined and run by the part: on WebAssembly inside the `input-focus` / `input-blur` decision, where
//   PreventPartHandler() stops the report; on Server from the part's own handler, whose dispatch reaches C# before the
//   module's report, which then applies nothing (TakeVerdict; ADR 01 Amendments 2026-12-01, audit finding F9).
// - 6b's input role: the module's keydown gate runs over the allowed set and locale symbols this part sends (decision 7 (a),
//   NUM-KEY-07/09); its key steps, edits, pastes, wheel steps and the hidden input's autofill reach the root as reports
//   (NUM-KEY-01/02, NUM-EVT-15/16, NUM-PTR-07, NUM-FRM-05). The consumer's `onkeydown`, `onpaste` and `oninput` are declined
//   and run as `onfocus` is, through the `input-key`, `input-paste` and `input-change` points (design point 1 (a)).
/// <summary>
/// Represents the text input of a number field: Base UI's <c>NumberField.Input</c>, rendered as an <c>input type="text"</c>
/// that shows the formatted value. It must be placed within a <see cref="NumberFieldRoot"/>.
/// </summary>
public sealed partial class NumberFieldInput : PartBase<NumberFieldInputState>
{
    private const string DefaultTag = "input";
    private const string RoleDescription = "Number field";

    private static readonly StateAttributesMapping<NumberFieldInputState> s_mapping = FieldValidityMapping.Create<NumberFieldInputState>();

    private readonly TaskCompletionSource attached = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly Action stateChanged;
    private readonly EventCallback onFocus;
    private readonly EventCallback onBlur;
    private readonly Action<NumberFieldFocusReport> focused;
    private readonly Action<NumberFieldBlurReport> blurred;
    private readonly Action<NumberFieldKeyStepReport> keyStepped;
    private readonly Action<NumberFieldStepperReport> stepperPressed;
    private readonly Action<NumberFieldChangeReport> changed;
    private readonly Action<NumberFieldPasteReport> pasted;
    private readonly Action<NumberFieldWheelReport> wheelStepped;
    private readonly Action<NumberFieldAutofillReport> autofilled;
    private readonly Action eventBehind;
    private NumberFieldRootContext? context;
    private NumberFieldTwin? twin;
    private TwinHandle<NumberFieldOptions>? handle;
    private NumberFieldOptions? sentOptions;
    private NumberFieldInputOptions? sentInput;
    private string? renderedValue;
    private int renderedVersion;
    private int sentVersion;
    private string? sentHidden;
    private int sentRepeats;
    private AttributeValue consumerFocus;
    private AttributeValue consumerBlur;
    private AttributeValue consumerKeyDown;
    private AttributeValue consumerPaste;
    private AttributeValue consumerInput;
    // One marker per declined handler: whichever of the decision and Blazor's own dispatch comes first runs the consumer.
    private readonly ConsumerMarker focusMarker = new(blazorFirst: true);
    private readonly ConsumerMarker blurMarker = new(blazorFirst: true);
    private readonly ConsumerMarker keyMarker = new(blazorFirst: true);
    private readonly ConsumerMarker pasteMarker = new(blazorFirst: false);
    private readonly ConsumerMarker inputMarker = new(blazorFirst: false);

    // Created the first time a consumer passes the handler: each handler slot costs every render (ADR 16 rule 7).
    private EventCallback onKeyDown;
    private EventCallback onPaste;
    private EventCallback onInput;
    private NumberFieldInputState? state;
    private int stateVersion = -1;

    /// <summary>Initializes a new instance of the <see cref="NumberFieldInput"/> class.</summary>
    public NumberFieldInput()
    {
        stateChanged = StateHasChanged;
        onFocus = CreateHandler<FocusEventArgs>("onfocus", e => RunConsumerAsync(e, consumerFocus, focusMarker));
        onBlur = CreateHandler<FocusEventArgs>("onblur", e => RunConsumerAsync(e, consumerBlur, blurMarker));
        // Audit findings F5 and F6: every report runs through the root's queue, one at a time, its exception to the renderer;
        // a report with a revision has it echoed whatever path its handler takes (F4). Audit finding F9: the consumer's
        // verdict on the focus, the blur and the key is taken when the report arrives, before the queue. A report C# has had takes
        // none: a verdict there is belongs to a report that is still to come (ADR 21 Amendments 2026-12-30).
        focused = report =>
        {
            bool vetoed = TakeVerdict(focusMarker, consumerFocus, null, report.Behind);
            context!.Root.Report(() =>
            {
                if (!vetoed)
                {
                    context.Root.HandleInputFocus();
                }

                return Task.CompletedTask;
            });
        };
        blurred = report =>
        {
            bool vetoed = IsVetoed(report, blurMarker, consumerBlur, report.Event, null, report.Behind, report.Again);
            context!.Root.Report(report, () => vetoed ? Task.CompletedTask : context.Root.HandleInputBlurAsync(report.Revision, report.Event));
        };
        keyStepped = report =>
        {
            bool vetoed = IsVetoed(report, keyMarker, consumerKeyDown, report.Event, report.Key, report.Behind, report.Again);
            context!.Root.Report(report, () => vetoed ? Task.CompletedTask : context.Root.HandleKeyStepAsync(report.Key, report.Revision, report.Event));
        };
        stepperPressed = report => context!.Root.Report(report, () => Task.CompletedTask);
        changed = report => context!.Root.Report(report, () => context.Root.HandleInputChangeAsync(report));
        pasted = report => context!.Root.Report(report, () => context.Root.HandleInputPasteAsync(report));
        wheelStepped = report => context!.Root.Report(report, () => context.Root.HandleWheelStepAsync(report.Direction, report.Event, report.Revision));
        autofilled = report => context!.Root.Report(() => context.Root.HandleAutofillAsync(report.Value, report.Event));
        eventBehind = () => context!.Root.MakeReportsNow();
    }

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    [CascadingParameter]
    private NumberFieldRootContext? RootContext { get; set; }

    /// <inheritdoc />
    protected override string DefaultTagName => DefaultTag;

    /// <inheritdoc />
    protected override NumberFieldInputState State
    {
        get
        {
            // NUM-STA-02: the root's state, rebuilt only when the root made a new one.
            if (state is null || stateVersion != context!.StateVersion)
            {
                NumberFieldRootState root = context!.State;
                stateVersion = context.StateVersion;
                state = new NumberFieldInputState(root.Value, root.InputValue, root.Required, root.Disabled, root.ReadOnly, root.Scrubbing, root.Touched, root.Dirty, root.Valid, root.Filled, root.Focused);
            }

            return state;
        }
    }

    /// <inheritdoc />
    protected override StateAttributesMapping<NumberFieldInputState>? StateAttributesMapping => s_mapping;

    // ADR 19 decision 8.
    /// <inheritdoc />
    private protected override bool Validating => context!.Validating;

    /// <summary>Gets a task that completes once the <c>number-field</c> module is attached (the browser fixtures' marker).</summary>
    internal Task TwinAttached => attached.Task;

    /// <inheritdoc />
    /// <exception cref="InvalidOperationException">The input is not placed within a <see cref="NumberFieldRoot"/>.</exception>
    protected override void OnInitialized()
    {
        context = NumberFieldRootContext.Require(RootContext);
        context.AddListener(stateChanged);
        context.Root.SetInputMounted(true);
        base.OnInitialized();
    }

    /// <inheritdoc />
    protected override void OnParametersSet()
    {
        consumerFocus = default;
        consumerBlur = default;
        consumerKeyDown = default;
        consumerPaste = default;
        consumerInput = default;
        if (AdditionalAttributes is null)
        {
            return;
        }

        foreach (KeyValuePair<string, object> pair in AdditionalAttributes)
        {
            if (!IsDeclined(pair.Key))
            {
                continue;
            }

            AttributeValue value = AttributeValue.FromObject(pair.Value);
            if (!MergeProps.IsHandler(pair.Key, value))
            {
                continue;
            }

            switch (pair.Key.ToLowerInvariant())
            {
                case "onfocus":
                    consumerFocus = value;
                    break;
                case "onblur":
                    consumerBlur = value;
                    break;
                case "onkeydown":
                    consumerKeyDown = value;
                    if (!onKeyDown.HasDelegate)
                    {
                        onKeyDown = CreateHandler<KeyboardEventArgs>("onkeydown", e => RunConsumerAsync(e, consumerKeyDown, keyMarker));
                    }

                    break;
                case "onpaste":
                    consumerPaste = value;
                    if (!onPaste.HasDelegate)
                    {
                        onPaste = CreateHandler<ClipboardEventArgs>("onpaste", e => RunConsumerAsync(e, consumerPaste, pasteMarker));
                    }

                    break;
                default:
                    consumerInput = value;
                    if (!onInput.HasDelegate)
                    {
                        onInput = CreateHandler<ChangeEventArgs>("oninput", e => RunConsumerAsync(e, consumerInput, inputMarker));
                    }

                    break;
            }
        }
    }

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (!Enabled || Element is not { } element)
        {
            return;
        }

        NumberFieldRoot root = context!.Root;
        context.PublishInput(element);
        if (handle is not null && root.AwaitsRender)
        {
            return;
        }

        string text = root.InputValue;
        int revision = root.EchoedRevision;
        int version = root.TextVersion;
        string allowed = root.AllowedCharacters();
        bool disabled = root.EffectiveDisabled;
        bool readOnly = root.ReadOnly;
        bool wheel = root.AllowWheelScrub && !disabled && !readOnly;
        bool hasMin = root.Min.HasValue;
        bool hasMax = root.Max.HasValue;
        string hidden = root.SerializedValue;
        bool again = sentRepeats != root.RepeatedReports;
        if (again)
        {
            // Any update since the page was last heard can be lost.
            sentRepeats = root.RepeatedReports;
            sentInput = null;
            sentVersion = -1;
            sentHidden = null;
        }

        bool gateChanged = sentInput is not { } gate
            || !ReferenceEquals(gate.Allowed, allowed)
            || gate.Min != hasMin
            || gate.Max != hasMax
            || gate.Wheel != wheel
            || gate.Disabled != disabled
            || gate.ReadOnly != readOnly;
        if (handle is null)
        {
            // The attach carries the text the page was given, which the module compares with the text the input shows; a newer
            // one follows with its own render, as an update.
            bool first = twin is null && renderedValue is not null;
            string shown = first ? renderedValue! : text;
            sentVersion = first ? renderedVersion : version;
            if (twin is null)
            {
                root.RestartReports();
                revision = 0;
                sentRepeats = root.RepeatedReports;
                twin = CreateTwin();
            }

            sentInput = InputOptions(root, allowed, hasMin, hasMax, wheel, disabled, readOnly);
            sentHidden = hidden;
            sentOptions = new NumberFieldOptions { Value = shown, Revision = revision, Version = sentVersion == 0 ? null : sentVersion, Input = sentInput, Hidden = hidden };
            TwinReferences? references = null;
            if (root.HiddenInput is { } hiddenInput)
            {
                references = new TwinReferences();
                references.Add(hiddenInput);
            }

            handle = await twin.AttachAsync(element, sentOptions, references);
            attached.TrySetResult();
            return;
        }

        // Compared before constructing, so an unchanged render allocates no options record.
        bool echoes = sentOptions is not { } sent || sent.Revision != revision;
        bool rewritten = sentVersion != version;
        bool renumbered = !string.Equals(sentHidden, hidden, StringComparison.Ordinal);
        if (!gateChanged && !echoes && !rewritten && !renumbered && string.Equals(sentOptions!.Value, text, StringComparison.Ordinal))
        {
            return;
        }

        // ADR 16 rule 7: the input part goes only with an update that changes it, and the module keeps the last one. The hidden
        // value goes with every answer to a report, which a held submit waits for (audit finding F7): the answer that changed it can be
        // lost with the connection, and a later one answers for both (R3-1 of the typing review, 2026-12-16). It also goes when it
        // changed without a report, by the application's own button or a stepper (2026-12-25): the module puts the last one it was told
        // of in place when it finds the input as it was before.
        NumberFieldInputOptions? input = null;
        if (gateChanged)
        {
            sentInput = InputOptions(root, allowed, hasMin, hasMax, wheel, disabled, readOnly);
            input = sentInput;
        }

        sentVersion = version;
        sentHidden = hidden;
        sentOptions = new NumberFieldOptions
        {
            Value = text,
            Revision = revision,
            Version = rewritten ? version : null,
            Caret = rewritten && root.TextCaret is var caret && caret != NumberFieldCaret.After(text) ? [caret.Anchor, caret.Focus] : null,
            Input = input,
            Hidden = echoes || again || renumbered ? hidden : null,
        };
        await handle.UpdateAsync(sentOptions);
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            context?.RemoveListener(stateChanged);
            context?.Root.SetInputMounted(false);
            if (context is not null && NumberFieldRootContext.SameElement(context.Root.InputElement, Element))
            {
                context.PublishInput(null);
            }

            if (twin is not null)
            {
                twin.InputFocused -= focused;
                twin.InputBlurred -= blurred;
                twin.KeyStepped -= keyStepped;
                twin.StepperPressed -= stepperPressed;
                twin.InputChanged -= changed;
                twin.InputPasted -= pasted;
                twin.WheelStepped -= wheelStepped;
                twin.Autofilled -= autofilled;
                twin.EventBehind -= eventBehind;
                twin.FocusDecider = null;
                twin.BlurDecider = null;
                twin.KeyDecider = null;
                twin.PasteDecider = null;
                twin.ChangeDecider = null;
                twin.MovedOptions = null;
                _ = twin.DisposeAsync().AsTask();
                twin = null;
                handle = null;
            }
        }

        base.Dispose(disposing);
    }

    /// <inheritdoc />
    protected override bool ForwardsConsumerHandler(string eventName)
    {
        return !IsDeclined(eventName);
    }

    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes)
    {
        NumberFieldRoot root = context!.Root;
        NumberFieldRootState rootState = context.State;
        attributes.Set("id", root.InputId);
        attributes.Set("required", rootState.Required);
        attributes.Set("disabled", rootState.Disabled);
        attributes.Set("readonly", rootState.ReadOnly);
        attributes.Set("inputmode", root.InputMode);
        // The handover at attach: the first text is rendered, then the module writes it. The text is the module's from the
        // moment the attach is sent: on Server a render while the attach is answered (the browser's culture arriving, or the
        // value of a digit the module reported inside it) would put its text over what the user types meanwhile.
        if (twin is null)
        {
            renderedValue = rootState.InputValue;
            renderedVersion = root.TextVersion;
        }

        attributes.Set("value", renderedValue);
        if (consumerFocus.IsHandler)
        {
            attributes.Set("onfocus", onFocus);
        }

        if (consumerBlur.IsHandler)
        {
            attributes.Set("onblur", onBlur);
        }

        if (consumerKeyDown.IsHandler)
        {
            attributes.Set("onkeydown", onKeyDown);
        }

        if (consumerPaste.IsHandler)
        {
            attributes.Set("onpaste", onPaste);
        }

        if (consumerInput.IsHandler)
        {
            attributes.Set("oninput", onInput);
        }
        attributes.Set("type", "text");
        attributes.Set("autocomplete", "off");
        attributes.Set("autocorrect", "off");
        attributes.Set("spellcheck", "false");
        attributes.Set("aria-roledescription", RoleDescription);

        // NUM-ARIA-03: the field label's id; a consumer aria-labelledby wins at the merge.
        if (root.Field.FieldLabelId is { } labelId)
        {
            attributes.Set("aria-labelledby", labelId);
        }
    }

    // ADR 02 Amendments 2026-10-21 (FinishAttributes); NUM-DOM-15: the field's validation props come last, so the composed
    // aria-describedby keeps the consumer's ids first and aria-invalid wins over a consumer value (NUM-ARIA-02/04).
    /// <inheritdoc />
    protected override void FinishAttributes(AttributeList attributes)
    {
        NumberFieldField field = context!.Root.Field;
        if (!field.InField)
        {
            return;
        }

        string? consumer = attributes.TryGetValue("aria-describedby", out AttributeValue current) && current.TryGetValue(out string text) ? text : null;
        if (field.DescribedBy(consumer) is { } describedBy)
        {
            attributes.Set("aria-describedby", describedBy);
        }
        else
        {
            attributes.Remove("aria-describedby");
        }

        if (field.AriaInvalid)
        {
            attributes.Set("aria-invalid", "true");
        }
        else
        {
            attributes.Remove("aria-invalid");
        }
    }

    // The review of the issue 549 fixes, 2026-12-20, finding 3 (issue 553): the attach of the handle moved to the element the part
    // was given carries what the module keeps from earlier updates, the gate, the hidden value C# holds and the version of
    // its text, so the new element's module gates the keys, holds a submit and judges an edit as the old one did.
    private NumberFieldOptions MovedOptions(NumberFieldOptions newest) => newest with
    {
        Input = sentInput ?? newest.Input,
        Hidden = context?.Root.SerializedValue ?? newest.Hidden,
        Version = sentVersion > 0 ? sentVersion : null,
        Caret = null,
        Moved = true,
    };

    private NumberFieldTwin CreateTwin()
    {
        NumberFieldTwin created = new(JSRuntime)
        {
            FocusDecider = snapshot => Decide(snapshot, consumerFocus, focusMarker),
            BlurDecider = snapshot => Decide(snapshot, consumerBlur, blurMarker),
            KeyDecider = snapshot => Decide(snapshot, consumerKeyDown, keyMarker),
            PasteDecider = snapshot => Decide(snapshot, consumerPaste, pasteMarker),
            ChangeDecider = snapshot => Decide(snapshot, consumerInput, inputMarker),
            MovedOptions = MovedOptions,
        };
        created.InputFocused += focused;
        created.InputBlurred += blurred;
        created.KeyStepped += keyStepped;
        created.StepperPressed += stepperPressed;
        created.InputChanged += changed;
        created.InputPasted += pasted;
        created.WheelStepped += wheelStepped;
        created.Autofilled += autofilled;
        created.EventBehind += eventBehind;
        return created;
    }

    // The decision, on WebAssembly only: the consumer's handler runs inside the dispatch, so its PreventPartHandler() keeps
    // the report back; the marker keeps Blazor's own dispatch of the same event from running it twice. Blazor dispatches
    // onkeydown (document, bubble) and onfocus and onblur (document, capture) before the module decides (the keydown at the
    // input's root node, focus and blur in the target phase): its run left the verdict, which the decision takes. On
    // WebAssembly both happen inside the one browser dispatch, and Blazor's run of the next such event replaces the verdict.
    // A keydown's verdict is taken only for the same key (audit finding F9): a key the module never decides on (a digit) leaves
    // Blazor's verdict behind, which must not answer the next step key's decision.
    private DecisionPolicy Decide(EventSnapshot snapshot, AttributeValue consumer, ConsumerMarker marker)
    {
        marker.Asked = true;
        if (!consumer.IsHandler)
        {
            return DecisionPolicy.Run;
        }

        if (marker.Take(string.Equals(snapshot.Type, "keydown", StringComparison.Ordinal) ? snapshot.Key : null, 0) is { } prevented)
        {
            return prevented ? DecisionPolicy.Stop : DecisionPolicy.Run;
        }

        marker.Decided = true;
        return AskConsumer(snapshot, consumer) ? DecisionPolicy.Stop : DecisionPolicy.Run;
    }

    // Runs the consumer's handler for an event Blazor did not bring; the result says whether it vetoed the part's own handling.
    private bool AskConsumer(EventSnapshot snapshot, AttributeValue consumer)
    {
        EventArgs args = snapshot.Type switch
        {
            "keydown" => new KeyboardEventArgs
            {
                Type = snapshot.Type,
                Key = snapshot.Key ?? string.Empty,
                Code = snapshot.Code ?? string.Empty,
                AltKey = snapshot.AltKey,
                CtrlKey = snapshot.CtrlKey,
                MetaKey = snapshot.MetaKey,
                ShiftKey = snapshot.ShiftKey,
            },
            "paste" => new ClipboardEventArgs { Type = snapshot.Type },
            "input" => new ChangeEventArgs(),
            _ => new FocusEventArgs { Type = snapshot.Type },
        };
        try
        {
            // The browser has its answer at the handler's first await; a failure behind it has no dispatch of Blazor's to go to.
            ConsumerTasks.Observe(consumer.InvokeAsync(args), this);
        }
        catch (Exception exception)
        {
            _ = DispatchExceptionAsync(exception);
        }

        return args.PartHandlerPrevented();
    }

    // NUM-API-25 and design point 1 (a): the consumer handlers the part runs itself.
    private static bool IsDeclined(string eventName) =>
        eventName.Equals("onfocus", StringComparison.OrdinalIgnoreCase)
        || eventName.Equals("onblur", StringComparison.OrdinalIgnoreCase)
        || eventName.Equals("onkeydown", StringComparison.OrdinalIgnoreCase)
        || eventName.Equals("onpaste", StringComparison.OrdinalIgnoreCase)
        || eventName.Equals("oninput", StringComparison.OrdinalIgnoreCase);

    private static NumberFieldInputOptions InputOptions(NumberFieldRoot root, string allowed, bool hasMin, bool hasMax, bool wheel, bool disabled, bool readOnly)
    {
        NumberLocaleDetails details = root.Formatter.LocaleDetails();
        return new NumberFieldInputOptions
        {
            Allowed = allowed,
            Decimal = details.Decimal,
            Currency = details.Currency,
            Percent = details.PercentSign,
            Min = hasMin,
            Max = hasMax,
            Wheel = wheel,
            Disabled = disabled,
            ReadOnly = readOnly,
            DevelopmentChecks = DevelopmentWarnings.IsEnabled ? true : null,
        };
    }

    private Task RunConsumerAsync(EventArgs e, AttributeValue consumer, ConsumerMarker marker)
    {
        bool pending = marker.Decided;
        marker.Decided = false;
        if (!consumer.IsHandler || pending)
        {
            return Task.CompletedTask;
        }

        Task task = consumer.InvokeAsync(e);
        if (marker.BlazorFirst)
        {
            marker.Hear((e as KeyboardEventArgs)?.Key, e.PartHandlerPrevented());
        }

        return task;
    }

    // Audit finding F9 (2026-12-01): the consumer's verdict for a report. On WebAssembly the decision took it inside the
    // dispatch, and a vetoed event sent no report. On Server the decision falls back to run without asking, and Blazor's
    // dispatch of the same event reaches C# first on the one circuit (ADR 04's first verification item): onfocus and onblur
    // from the document in the capture phase, before the module's listener on the input; and the module sends a step report
    // after the keydown's dispatch has ended (js/number-field.ts), so after Blazor's listener whenever it was added. A verdict
    // left by an event that sent no report (a digit, a key a listener prevented) stays behind, and a keydown's is taken only for the same key.
    // ADR 21 Amendments 2026-12-30, "the application's word on each key behind a submission": reports can come behind several such events, so each
    // says how many of its kind Blazor has told C# of since.
    private static bool TakeVerdict(ConsumerMarker marker, AttributeValue consumer, string? key, int behind)
    {
        if (marker.Asked)
        {
            marker.Asked = false;
            return false;
        }

        return marker.Take(key, behind) == true && consumer.IsHandler;
    }

    // ADR 21 Amendments 2026-12-30, "a key the connection took is the application's too". A connection that drops takes Blazor's event along with
    // the report, and only the report is sent again. Without a verdict behind it the consumer never heard of the event, and hears of it now.
    private bool IsVetoed(NumberFieldLineReport report, ConsumerMarker marker, AttributeValue consumer, EventSnapshot snapshot, string? key, int behind, bool again)
    {
        if (context!.Root.Leaves(report))
        {
            // The report comes again, maybe behind events the connection took, which C# can't count.
            if (marker.HasVerdict(key, behind))
            {
                (marker.Left ??= [])[report.Revision] = TakeVerdict(marker, consumer, key, behind);
            }

            return false;
        }

        if (!context.Root.IsNext(report))
        {
            return false;
        }

        if (marker.Left?.Remove(report.Revision, out bool vetoed) == true)
        {
            return vetoed;
        }

        return again && !marker.Asked && consumer.IsHandler && !marker.HasVerdict(key, behind) ? AskConsumer(snapshot, consumer) : TakeVerdict(marker, consumer, key, behind);
    }

    // Whether the decision or Blazor's dispatch ran a declined consumer handler for the event in flight.
    private sealed class ConsumerMarker(bool blazorFirst)
    {
        // A held key repeats some 60 times a second, and what it does waits for a submission for 5 s at most.
        private const int MostVerdicts = 1024;

        // The verdicts of Blazor's dispatch, the newest last. Those that no report asked for go by the bound.
        private List<Verdict>? verdicts;

        public bool BlazorFirst { get; } = blazorFirst;

        public bool Decided { get; set; }

        // The decision was asked for the event in flight (WebAssembly): it took the verdict, so its report carries none.
        public bool Asked { get; set; }

        // The verdicts on the events whose reports C# left for now, by the report's revision.
        public Dictionary<int, bool>? Left { get; set; }

        /// <summary>Keeps the verdict of a run Blazor's dispatch made.</summary>
        /// <param name="key">The key of a keydown, or <see langword="null"/> for another event.</param>
        /// <param name="prevented">Whether the consumer vetoed the part's own handling.</param>
        public void Hear(string? key, bool prevented)
        {
            verdicts ??= [];
            if (verdicts.Count == MostVerdicts)
            {
                verdicts.RemoveRange(0, MostVerdicts / 2);
            }

            verdicts.Add(new Verdict(key, prevented));
        }

        /// <summary>Tells whether Blazor's dispatch left a verdict on an event: a key's holds for the same key alone.</summary>
        /// <param name="key">The key, or <see langword="null"/> for another event.</param>
        /// <param name="behind">How many events Blazor has told C# of since.</param>
        /// <returns><see langword="true"/> when the consumer has heard of it.</returns>
        public bool HasVerdict(string? key, int behind) => Find(key, behind) >= 0;

        /// <summary>Takes the verdict Blazor's dispatch left on an event, once.</summary>
        /// <param name="key">The key, or <see langword="null"/> for another event.</param>
        /// <param name="behind">How many events Blazor has told C# of since.</param>
        /// <returns>Whether the consumer vetoed the part's own handling; <see langword="null"/> where it has not heard of the event.</returns>
        public bool? Take(string? key, int behind)
        {
            int index = Find(key, behind);
            if (index < 0)
            {
                return null;
            }

            Verdict verdict = verdicts![index];
            verdicts[index] = verdict with { Taken = true };
            return verdict.Prevented;
        }

        private int Find(string? key, int behind)
        {
            int count = verdicts?.Count ?? 0;
            int index = count - 1 - behind;
            return index >= 0 && index < count && verdicts![index] is { Taken: false } verdict && (key is null || string.Equals(verdict.Key, key, StringComparison.Ordinal))
                ? index
                : -1;
        }

        private readonly record struct Verdict(string? Key, bool Prevented, bool Taken = false);
    }
}
