using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// The button mechanism as a button-like part uses it (button-behavior.md, UBT; ADR 04 §1 button row, §3 decision point
// `activate`, fallback run); lifted from Button (M1 track 4) by CollapsibleTrigger (M1 track 6), which its hand-over
// proposed, so Button, CollapsibleTrigger and later Toggle share one copy.
//
// Base UI merges the consumer's props *before* the mechanism (`[elementProps, getButtonProps]`), so the mechanism gates
// the consumer's click, mousedown, pointerdown, keydown and keyup handlers (UBT-EVT-01/03). The pipeline merges the
// consumer after the part, so the part declines those handlers (ForwardsConsumerHandler, ADR 02 Amendments 2026-10-21)
// and the pipeline leaves them off the element:
// - while disabled, all five, so Blazor has nothing to invoke (the module default-prevents click and pointerdown);
// - always, keydown and keyup, which the part runs itself from its own handler. On WebAssembly the module's activation
//   decision point runs the consumer's key handler synchronously inside the dispatch (a `PreventPartHandler()` there
//   answers `stop`), and Blazor then dispatches the same event; the part handler skips that one dispatch so the
//   consumer's handler runs once. On Server the decision falls back to `run` (ADR 01 relaxation table) and the part
//   handler always runs the consumer's.
// Every other handler is forwarded unchanged (UBT-PTR-04), and a substitute element's own handlers are not gated.
// The hidden-input bridge (UBT-EVT-09; ADR 12 Amendments 2026-10-22 item 4, M2 track 4) is shared here by Switch, Checkbox
// and Radio, which turn HiddenInput on: the module forwards root clicks to the input the part renders after its element,
// and each toggle reaches the part's ToggleRequest, inside the `toggle` decision on WebAssembly (a refusal reverts the box
// natively) or from the module's report otherwise (a refusal raises RestoreRequested, so the part restores the input
// through the `dom` primitive). The consumer's onclick must run before the toggle (SWT-PTR-09), so with the bridge on it
// is declined too: the `activate` decision runs it on WebAssembly with a one-shot marker, and the part's own onclick
// handler runs it otherwise (on Server after the toggle, the order of the ADR 01 row "EVD-EVT-26 against composite/button
// key handling").
// ToolbarInput turns InputItem on (UBT-DOM-12; design point 14.5 (a) of M3 track 4, settled by the orchestrator
// 2026-10-27): the module never activates the input, and the part declines none of the consumer's handlers, which run
// after the module's prevention. The attributes of UBT-ALG-03 are ButtonAttributeWriter's. Attach: by Element; by the
// generated id under a substitute callback; by a late id drawn after the first render when a component root leaves no
// Element (ADR 02 decision 1).
/// <summary>The button mechanism of one button-like part: its consumer handler gate, its attributes and its <see cref="ButtonTwin"/>.</summary>
internal sealed class ButtonBehavior : IDisposable
{
    private static readonly PressAndHoldOptions s_pressAndHold = new();

    private readonly IJSRuntime jsRuntime;
    private readonly ILogger logger;
    private readonly ButtonDevelopmentLog developmentLog;
    private readonly PartIdGenerator idGenerator;
    private readonly Action stateChanged;
    private readonly Func<Exception, Task> dispatchException;
    private readonly EventCallback onClick;
    private EventCallback onKeyDown;
    private EventCallback onKeyUp;
    private LazySignal attachedSignal;
    private AttributeValue consumerKeyDown;
    private AttributeValue consumerKeyUp;
    private AttributeValue consumerClick;
    private DecidedClick? decidedClick;
    private DecidedKey? decidedKeyDown;
    private DecidedKey? decidedKeyUp;
    private ButtonTwin? twin;
    private TwinHandle<ButtonOptions>? handle;
    private ButtonOptions? sentOptions;
    private string? lateId;

    // Issue 277 (Combobox's keystroke budget, ADR 16 rule 7): the members only some parts set, the hidden-input bridge's
    // request and restore (Switch, Checkbox, Radio) and the press-and-hold repeater (NumberField's steppers), live in one
    // object made on first set, so a behavior without them is no larger than before the repeater was added.
    private Extensions? extras;

    /// <summary>Initializes a new instance of the <see cref="ButtonBehavior"/> class.</summary>
    /// <param name="jsRuntime">The runtime the twin imports its module through.</param>
    /// <param name="logger">The logger of the part, which receives the declared-mode messages.</param>
    /// <param name="developmentLog">The once-per-session set of the declared-mode messages.</param>
    /// <param name="idGenerator">The source of the late id of a component root.</param>
    /// <param name="stateChanged">Renders the part again; called to render a late id.</param>
    /// <param name="dispatchException">Routes an exception of a consumer handler that ran in a decision to the part.</param>
    /// <param name="onKeyDown">The part's own <c>onkeydown</c> handler, which calls <see cref="HandleKeyDownAsync"/>.</param>
    /// <param name="onKeyUp">The part's own <c>onkeyup</c> handler, which calls <see cref="HandleKeyUpAsync"/>.</param>
    /// <param name="onClick">
    /// The part's own <c>onclick</c> handler, which calls <see cref="HandleClickAsync"/>; needed only with
    /// <see cref="HiddenInput"/>.
    /// </param>
    public ButtonBehavior(
        IJSRuntime jsRuntime,
        ILogger logger,
        ButtonDevelopmentLog developmentLog,
        PartIdGenerator idGenerator,
        Action stateChanged,
        Func<Exception, Task> dispatchException,
        EventCallback onKeyDown,
        EventCallback onKeyUp,
        EventCallback onClick = default)
    {
        this.jsRuntime = jsRuntime;
        this.logger = logger;
        this.developmentLog = developmentLog;
        this.idGenerator = idGenerator;
        this.stateChanged = stateChanged;
        this.dispatchException = dispatchException;
        this.onKeyDown = onKeyDown;
        this.onKeyUp = onKeyUp;
        this.onClick = onClick;
    }

    private Extensions Extras => extras ??= new Extensions();

    // MNU-EDGE-06: the rendered element is inspected for the development warning only, so a production app (the switch
    // off) never asks for it; the switch is read only for a part that has a disabled-element owner.
    private bool DisabledElementCheck => DisabledElementPart is not null && DevelopmentWarnings.IsEnabled;

    /// <summary>Gets or sets a value indicating whether the element ignores user interaction.</summary>
    /// <value>The part's effective disabled state.</value>
    public bool Disabled { get; set; }

    // PSH-EDGE-02: a popup trigger gives its handle this logger.
    /// <summary>Gets the logger of the part, which a popup trigger also gives its handle.</summary>
    public ILogger Logger => logger;

    /// <summary>Gets or sets a value indicating whether the element is declared a native <c>button</c>.</summary>
    /// <value>The part's <c>NativeButton</c> parameter.</value>
    public bool Native { get; set; } = true;

    /// <summary>Gets or sets a value indicating whether a disabled element stays focusable.</summary>
    /// <value><see langword="null"/> when the part does not specify it.</value>
    public bool? FocusableWhenDisabled { get; set; }

    /// <summary>Gets or sets a value indicating whether the element's clicks are forwarded to the hidden input the part renders after it.</summary>
    /// <value><see langword="true"/> for Switch, Checkbox and Radio; the default is <see langword="false"/>.</value>
    public bool HiddenInput { get; set; }

    /// <summary>Gets or sets a value indicating whether the bridged input refuses user toggles.</summary>
    /// <value>The part's <c>ReadOnly</c> parameter.</value>
    public bool ReadOnly { get; set; }

    /// <summary>Gets or sets a value indicating whether an <c>Enter</c> keydown is prevented and never activates the element.</summary>
    /// <value><see langword="true"/> for Checkbox and Radio; the default is <see langword="false"/>.</value>
    public bool SuppressEnter { get; set; }

    // UBT-DOM-12, TLB-API-14; design point 14.5 (a) of M3 track 4, settled by the orchestrator 2026-10-27.
    /// <summary>Gets or sets a value indicating whether the element is a toolbar input, which no key activates and whose consumer handlers are never declined.</summary>
    /// <value>
    /// <see langword="true"/> for ToolbarInput, which renders its own attributes; the default is <see langword="false"/>.
    /// </value>
    public bool InputItem { get; set; }

    // MNU-EDGE-06 (MenuSubmenuTrigger.tsx:134-145; settled by the orchestrator 2026-11-10 as option (a)).
    /// <summary>Gets or sets the component name the disabled-element development warning names.</summary>
    /// <value>
    /// The part's name, such as <c>MenuSubmenuTrigger</c>, which turns the module's check on; the default <see langword="null"/>
    /// leaves it off.
    /// </value>
    public string? DisabledElementPart { get; set; }

    /// <summary>Gets or sets the part's request for a toggle of its hidden input.</summary>
    /// <value>
    /// A function that receives the input's new <c>checked</c> value, or <see langword="null"/> when the toggle is decided
    /// inside the click and the part infers it, and the click's snapshot; its task's result is <see langword="true"/> when
    /// the part's value afterwards equals the input's new value. <see langword="null"/> ignores toggles.
    /// </value>
    public Func<bool?, EventSnapshot, Task<bool>>? ToggleRequest
    {
        get => extras?.ToggleRequest;
        set => Extras.ToggleRequest = value;
    }

    /// <summary>Gets or sets the action that restores the hidden input after a toggle the part refused once the browser had applied it.</summary>
    /// <value>The part's restore, which raises the <c>dom</c> primitive's restore count; or <see langword="null"/>.</value>
    public Action? RestoreRequested
    {
        get => extras?.RestoreRequested;
        set => Extras.RestoreRequested = value;
    }

    /// <summary>Gets or sets what the answer to a toggle waits for that the page awaits.</summary>
    /// <value>A function whose task completes once the page has the hidden inputs the toggle leaves; or <see langword="null"/>.</value>
    public Func<Task>? ToggleSettler
    {
        get => extras?.ToggleSettler;
        set => Extras.ToggleSettler = value;
    }

    // UBT-ALG-07; issue 277 deliverable 3, decision 16 (a), chosen by the user 2026-11-18.
    /// <summary>Gets or sets the press-and-hold repeater, which turns it on.</summary>
    /// <value>NumberField's steppers' repeater; <see langword="null"/>, the default, for none. Set it before the first attach.</value>
    public ButtonHold? Hold
    {
        get => extras?.Hold;
        set => Extras.Hold = value;
    }

    /// <summary>Gets the id the behavior drew for an element that a component root rendered.</summary>
    /// <value>The late id, or <see langword="null"/> while none was needed.</value>
    public string? LateId => lateId;

    /// <summary>Gets a task that completes when the behavior is attached to the element.</summary>
    /// <value>A task that completes after the first interactive render has attached the behavior.</value>
    public Task TwinAttached => attachedSignal.Task;

    /// <summary>Gets a value indicating whether the consumer supplied an <c>onkeydown</c> handler.</summary>
    public bool HasConsumerKeyDown => consumerKeyDown.IsHandler;

    /// <summary>Gets a value indicating whether the consumer supplied an <c>onkeyup</c> handler.</summary>
    public bool HasConsumerKeyUp => consumerKeyUp.IsHandler;


    /// <inheritdoc />
    public void Dispose()
    {
        if (twin is not null)
        {
            twin.NativeButtonMismatched -= ReportNativeButtonMismatch;
            twin.DisabledElementDetected -= ReportDisabledElement;
            twin.Toggled -= OnToggled;
            if (Hold is { } repeater)
            {
                twin.HoldTicked -= OnHoldTicked;
                twin.HoldStopped -= repeater.Stopped;
                twin.HoldClicked -= repeater.Clicked;
            }
            twin.ActivationDecider = null;
            twin.ToggleDecider = null;
            twin.ToggleSettler = null;
            _ = twin.DisposeAsync().AsTask();
            twin = null;
            handle = null;
        }
    }

    /// <summary>Determines whether the consumer's attributes supply an <c>onkeydown</c> or <c>onkeyup</c> handler.</summary>
    /// <param name="additionalAttributes">The part's unmatched attributes.</param>
    /// <returns><see langword="true"/> when a consumer key handler is present; otherwise, <see langword="false"/>.</returns>
    public static bool HasConsumerKeyHandlers(IReadOnlyDictionary<string, object>? additionalAttributes)
    {
        if (additionalAttributes is null)
        {
            return false;
        }

        if (additionalAttributes is UnmatchedAttributesBag bag)
        {
            ReadOnlySpan<KeyValuePair<string, object>> entries = bag.Span;
            for (int i = 0; i < entries.Length; i++)
            {
                string key = entries[i].Key;
                if ((IsKeyDown(key) || IsKeyUp(key)) && MergeProps.IsHandler(key, AttributeValue.FromObject(entries[i].Value)))
                {
                    return true;
                }
            }

            return false;
        }

        if (additionalAttributes is Dictionary<string, object> dict)
        {
            foreach (KeyValuePair<string, object> pair in dict)
            {
                if ((IsKeyDown(pair.Key) || IsKeyUp(pair.Key)) && MergeProps.IsHandler(pair.Key, AttributeValue.FromObject(pair.Value)))
                {
                    return true;
                }
            }

            return false;
        }

        foreach (KeyValuePair<string, object> pair in additionalAttributes)
        {
            if ((IsKeyDown(pair.Key) || IsKeyUp(pair.Key)) && MergeProps.IsHandler(pair.Key, AttributeValue.FromObject(pair.Value)))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>Finds the consumer's <c>onclick</c> handler when present.</summary>
    /// <param name="additionalAttributes">The part's unmatched attributes.</param>
    /// <returns>The handler, or the default value when none is supplied.</returns>
    public static AttributeValue FindConsumerClick(IReadOnlyDictionary<string, object>? additionalAttributes)
    {
        if (additionalAttributes is null || !additionalAttributes.TryGetValue("onclick", out object? rawValue))
        {
            return default;
        }

        AttributeValue value = AttributeValue.FromObject(rawValue);
        return MergeProps.IsHandler("onclick", value) ? value : default;
    }

    /// <summary>Determines whether a consumer handler is forwarded when button behavior is delegated or elided.</summary>
    /// <param name="eventName">The event's attribute name in lowercase.</param>
    /// <param name="disabled">Whether the element is disabled.</param>
    /// <returns><see langword="false"/> for key handlers and, while disabled, press handlers; otherwise, <see langword="true"/>.</returns>
    public static bool ForwardsWhenDelegated(string eventName, bool disabled) =>
        !(IsKeyDown(eventName) || IsKeyUp(eventName) || (disabled && IsGated(eventName)));

    /// <summary>Finds the consumer's key handlers, which the part declines and runs itself.</summary>
    /// <param name="additionalAttributes">The part's unmatched attributes.</param>
    public void SetConsumerAttributes(IReadOnlyDictionary<string, object>? additionalAttributes)
    {
        consumerKeyDown = default;
        consumerKeyUp = default;
        consumerClick = default;
        if (Hold is { } resetHold)
        {
            resetHold.ConsumerPointerDown = default;
        }

        if (additionalAttributes is null)
        {
            return;
        }

        if (additionalAttributes is UnmatchedAttributesBag bag)
        {
            ReadOnlySpan<KeyValuePair<string, object>> entries = bag.Span;
            for (int i = 0; i < entries.Length; i++)
            {
                InspectConsumerAttribute(entries[i].Key, entries[i].Value);
            }

            return;
        }

        if (additionalAttributes is Dictionary<string, object> dict)
        {
            foreach (KeyValuePair<string, object> pair in dict)
            {
                InspectConsumerAttribute(pair.Key, pair.Value);
            }

            return;
        }

        foreach (KeyValuePair<string, object> pair in additionalAttributes)
        {
            InspectConsumerAttribute(pair.Key, pair.Value);
        }
    }

    /// <summary>Sets the part's key handlers lazily once a consumer supplies <c>onkeydown</c> or <c>onkeyup</c>.</summary>
    /// <param name="keyDown">The part's <c>onkeydown</c> handler.</param>
    /// <param name="keyUp">The part's <c>onkeyup</c> handler.</param>
    public void SetKeyHandlers(EventCallback keyDown, EventCallback keyUp)
    {
        onKeyDown = keyDown;
        onKeyUp = keyUp;
    }

    /// <summary>Determines whether the consumer's handler for an event is rendered on the element.</summary>
    /// <param name="eventName">The event's attribute name in lowercase.</param>
    /// <returns>
    /// <see langword="true"/> for every handler with <see cref="InputItem"/>; otherwise <see langword="false"/> for the key
    /// handlers, for <c>onclick</c> with <see cref="HiddenInput"/>, and for the press handlers while disabled.
    /// </returns>
    public bool ForwardsConsumerHandler(string eventName)
    {
        // Base UI merges a toolbar input's handlers after its own and runs them whatever the disabled state
        // (toolbar/input/ToolbarInput.tsx:73); the module, whose listeners run first, has already prevented the default.
        if (InputItem)
        {
            return true;
        }

        return !(IsKeyDown(eventName) || IsKeyUp(eventName) || (HiddenInput && IsClick(eventName)) || (Hold is not null && IsPointerDown(eventName)) || (Disabled && IsGated(eventName)));
    }

    /// <summary>Adds the button attributes and the part's key handlers to a render.</summary>
    /// <param name="attributes">The part-supplied attributes.</param>
    /// <param name="consumerId">The part's id when the consumer supplied one or a generated one was drawn.</param>
    /// <param name="composite"><see langword="true"/> for an item of a composite widget.</param>
    public void AddAttributes(AttributeList attributes, string? consumerId, bool composite)
    {
        if (lateId is not null && consumerId is null)
        {
            attributes.Set("id", lateId);
        }

        ButtonAttributeWriter.Write(attributes, Native, Disabled, FocusableWhenDisabled, composite);

        if (!Disabled)
        {
            if (consumerKeyDown.IsHandler)
            {
                attributes.Set("onkeydown", onKeyDown);
            }

            if (consumerKeyUp.IsHandler)
            {
                attributes.Set("onkeyup", onKeyUp);
            }

            if (HiddenInput && consumerClick.IsHandler)
            {
                attributes.Set("onclick", onClick);
            }

            if (Hold is { ConsumerPointerDown.IsHandler: true, PointerDownHandler.HasDelegate: true } repeater)
            {
                attributes.Set("onpointerdown", repeater.PointerDownHandler);
            }
        }
    }

    /// <summary>Determines whether the button requires a browser-side twin handle in its current configuration.</summary>
    /// <param name="composite"><see langword="true"/> for an item of a composite widget.</param>
    /// <returns><see langword="true"/> when the browser-side module has active behavior for the current options; otherwise, <see langword="false"/>.</returns>
    public bool NeedsTwin(bool composite) =>
        DevelopmentWarnings.IsEnabled
        || !Native
        || Disabled
        || composite
        || HiddenInput
        || ReadOnly
        || SuppressEnter
        || InputItem
        || Hold is not null
        || DisabledElementCheck;

    /// <summary>Attaches the twin after the first render that showed the element, then sends options that changed.</summary>
    /// <param name="enabled">Whether the part rendered its element.</param>
    /// <param name="element">The element, or <see langword="null"/> under a substitute callback or component root.</param>
    /// <param name="id">The part's id (the consumer's or the generated one), or <see langword="null"/>.</param>
    /// <param name="composite"><see langword="true"/> for an item of a composite widget.</param>
    /// <returns>A task that completes when the module has the options.</returns>
    public Task AfterRenderAsync(bool enabled, ElementReference? element, string? id, bool composite)
    {
        if (!enabled)
        {
            handle = null;
            sentOptions = null;
            return twin?.KeepOnlyAsync(null).AsTask() ?? Task.CompletedTask;
        }

        if (handle is not null)
        {
            // `Render` can give the part another element, and `Enabled` takes it and gives a new one back.
            if (!string.Equals(handle.Key, element?.Id ?? id ?? lateId, StringComparison.Ordinal))
            {
                handle = null;
                return AttachSlowAsync(element, id, composite);
            }

            ButtonOptions? next = NextOptions(composite);
            if (next is null)
            {
                return Task.CompletedTask;
            }

            sentOptions = next;
            return handle.UpdateAsync(next).AsTask();
        }

        if (!NeedsTwin(composite))
        {
            attachedSignal.Complete();
            return Task.CompletedTask;
        }

        return AttachSlowAsync(element, id, composite);
    }

    /// <summary>Runs the consumer's <c>onkeydown</c> handler from the part's own, unless a decision already ran it.</summary>
    /// <param name="e">The event arguments.</param>
    /// <returns>The consumer handler's task.</returns>
    public Task HandleKeyDownAsync(KeyboardEventArgs e) => RunConsumerKeyHandlerAsync(e, consumerKeyDown, ref decidedKeyDown);

    /// <summary>Runs the consumer's <c>onclick</c> handler from the part's own, unless a decision already ran it.</summary>
    /// <param name="e">The event arguments.</param>
    /// <returns>The consumer handler's task.</returns>
    public Task HandleClickAsync(MouseEventArgs e)
    {
        DecidedClick? pending = decidedClick;
        decidedClick = null;
        if (!consumerClick.IsHandler || Disabled || (pending is { } click && click == DecidedClick.From(e)))
        {
            return Task.CompletedTask;
        }

        return consumerClick.InvokeAsync(e);
    }

    /// <summary>Runs the consumer's <c>onkeyup</c> handler from the part's own, unless a decision already ran it.</summary>
    /// <param name="e">The event arguments.</param>
    /// <returns>The consumer handler's task.</returns>
    public Task HandleKeyUpAsync(KeyboardEventArgs e) => RunConsumerKeyHandlerAsync(e, consumerKeyUp, ref decidedKeyUp);

    /// <summary>Runs the consumer's <c>onpointerdown</c> handler from the part's own, unless the hold-start decision already ran it.</summary>
    /// <param name="e">The event arguments.</param>
    /// <returns>The consumer handler's task.</returns>
    public Task HandlePointerDownAsync(PointerEventArgs e)
    {
        if (Hold is not { } repeater)
        {
            return Task.CompletedTask;
        }

        bool pending = repeater.DecidedPointerDown;
        repeater.DecidedPointerDown = false;
        return !repeater.ConsumerPointerDown.IsHandler || Disabled || pending ? Task.CompletedTask : RunLatePointerDownAsync(repeater, e);
    }

    // NUM-PTR-03, UBT-PTR-06/07; issue 277 deliverable 3 (iii): a tick that applied nothing stops the repeat.
    /// <summary>Stops the running press-and-hold sequence at once; the release is still reported.</summary>
    /// <returns>A task that completes when the module has the update, or at once while the behavior is not attached.</returns>
    public Task StopHoldAsync()
    {
        if (Hold is not { } repeater)
        {
            return Task.CompletedTask;
        }

        repeater.Stop++;
        if (handle is null || handle.IsDisposed || sentOptions is null)
        {
            return Task.CompletedTask;
        }

        ButtonOptions options = sentOptions with { PressAndHold = (sentOptions.PressAndHold ?? s_pressAndHold) with { Stop = repeater.Stop } };
        sentOptions = options;
        return handle.UpdateAsync(options).AsTask();
    }

    private static bool IsGated(string name)
    {
        return string.Equals(name, "onclick", StringComparison.OrdinalIgnoreCase)
            || string.Equals(name, "onmousedown", StringComparison.OrdinalIgnoreCase)
            || string.Equals(name, "onpointerdown", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsPointerDown(string name) => string.Equals(name, "onpointerdown", StringComparison.OrdinalIgnoreCase);

    private static bool IsClick(string name) => string.Equals(name, "onclick", StringComparison.OrdinalIgnoreCase);

    private static bool IsKeyDown(string name) => string.Equals(name, "onkeydown", StringComparison.OrdinalIgnoreCase);

    private static bool IsKeyUp(string name) => string.Equals(name, "onkeyup", StringComparison.OrdinalIgnoreCase);

    private async Task AttachSlowAsync(ElementReference? element, string? id, bool composite)
    {
        string? elementId = null;
        if (element is null)
        {
            elementId = id ?? lateId;
            if (elementId is null)
            {
                // A substitute whose root is a component leaves no element reference: render an id, attach next time.
                lateId = idGenerator.Next();
                stateChanged();
                return;
            }
        }

        // Sent before the attach and awaited after it, so no render comes between the options and the attach that carries them.
        twin ??= CreateTwin();
        ValueTask released = twin.KeepOnlyAsync(element?.Id ?? elementId);
        ButtonOptions options = Options(composite);
        sentOptions = options;
        TwinHandle<ButtonOptions> attached = elementId is null
            ? await twin.AttachAsync(element!.Value, options)
            : await twin.AttachAsync(elementId, options);

        // Disposed meanwhile: the part has another element by now, or none.
        if (!attached.IsDisposed)
        {
            handle = attached;
        }

        await released;
        attachedSignal.Complete();
    }

    private ButtonTwin CreateTwin()
    {
        ButtonTwin created = new(jsRuntime) { ActivationDecider = Decide, ToggleDecider = DecideToggle, ToggleSettler = ToggleSettler };
        created.NativeButtonMismatched += ReportNativeButtonMismatch;
        created.DisabledElementDetected += ReportDisabledElement;
        created.Toggled += OnToggled;
        if (Hold is { } repeater)
        {
            created.HoldTicked += OnHoldTicked;
            created.HoldStopped += repeater.Stopped;
            created.HoldClicked += repeater.Clicked;
        }
        return created;
    }

    private ButtonOptions Options(bool composite)
    {
        return new ButtonOptions
        {
            Disabled = Disabled,
            FocusableWhenDisabled = FocusableWhenDisabled,
            Native = Native,
            Composite = composite,
            HiddenInput = HiddenInput,
            ReadOnly = ReadOnly,
            SuppressEnter = SuppressEnter,
            InputItem = InputItem,
            DisabledElementCheck = DisabledElementCheck,
            PressAndHold = Hold is not { } repeater ? null : repeater.FocusTarget is null && repeater.Stop == 0 ? s_pressAndHold : new PressAndHoldOptions { FocusTarget = repeater.FocusTarget, Stop = repeater.Stop },
        };
    }

    // Compares before constructing, so an unchanged re-render allocates no options record.
    private ButtonOptions? NextOptions(bool composite)
    {
        if (sentOptions is { } sent && sent.Disabled == Disabled && sent.FocusableWhenDisabled == FocusableWhenDisabled && sent.Native == Native && sent.Composite == composite
            && sent.HiddenInput == HiddenInput && sent.ReadOnly == ReadOnly && sent.SuppressEnter == SuppressEnter && sent.InputItem == InputItem
            && sent.DisabledElementCheck == DisabledElementCheck
            && (sent.PressAndHold is not null) == (Hold is not null)
            && (sent.PressAndHold is not { } hold || (string.Equals(hold.FocusTarget, Hold!.FocusTarget, StringComparison.Ordinal) && hold.Stop == Hold.Stop)))
        {
            return null;
        }

        return Options(composite);
    }

    private void ReportNativeButtonMismatch(bool expectedNative) => developmentLog.ReportNativeButtonMismatch(logger, expectedNative);

    private void ReportDisabledElement()
    {
        if (DisabledElementPart is { } part)
        {
            developmentLog.ReportDisabledElement(logger, part);
        }
    }

    // The activation decision point, on WebAssembly only (ButtonTwin.ActivationDecider): the consumer's key handler
    // runs here, inside the dispatch, so its PreventPartHandler() can stop the activation (UBT-KEY-03/04/06).
    private DecisionPolicy Decide(EventSnapshot snapshot)
    {
        if (string.Equals(snapshot.Type, "click", StringComparison.Ordinal))
        {
            return DecideClick(snapshot);
        }

        // The `hold-start` point (NUM-PTR-02) asks with the press of a press-and-hold element.
        if (string.Equals(snapshot.Type, "pointerdown", StringComparison.Ordinal))
        {
            return DecideHoldStart(snapshot);
        }

        bool keyUp = string.Equals(snapshot.Type, "keyup", StringComparison.Ordinal);
        AttributeValue consumer = keyUp ? consumerKeyUp : consumerKeyDown;
        if (!consumer.IsHandler || Disabled)
        {
            return DecisionPolicy.Run;
        }

        KeyboardEventArgs args = snapshot.ToKeyboardEventArgs();
        DecidedKey decided = DecidedKey.From(args);
        if (keyUp)
        {
            decidedKeyUp = decided;
        }
        else
        {
            decidedKeyDown = decided;
        }

        try
        {
            // Only the synchronous part of the handler can veto; an asynchronous rest runs on (ADR 04 §3).
            Task task = consumer.InvokeAsync(args);
            if (!task.IsCompleted)
            {
                _ = ObserveAsync(task);
            }
            else if (task.IsFaulted)
            {
                _ = dispatchException(task.Exception!.GetBaseException());
            }
        }
        catch (Exception exception)
        {
            _ = dispatchException(exception);
        }

        return args.PartHandlerPrevented() ? DecisionPolicy.Stop : DecisionPolicy.Run;
    }

    // The bridge's root click on WebAssembly: the consumer's declined onclick runs here, before the module forwards the
    // click to the input, and a PreventPartHandler() there stops the forward (SWT-PTR-09).
    private DecisionPolicy DecideClick(EventSnapshot snapshot)
    {
        if (!HiddenInput || !consumerClick.IsHandler || Disabled)
        {
            return DecisionPolicy.Run;
        }

        MouseEventArgs args = new()
        {
            Type = snapshot.Type,
            Detail = snapshot.Detail,
            Buttons = snapshot.Buttons,
            AltKey = snapshot.AltKey,
            CtrlKey = snapshot.CtrlKey,
            MetaKey = snapshot.MetaKey,
            ShiftKey = snapshot.ShiftKey,
        };
        decidedClick = DecidedClick.From(args);
        try
        {
            RunSynchronousPart(consumerClick.InvokeAsync(args));
        }
        catch (Exception exception)
        {
            _ = dispatchException(exception);
        }

        return args.PartHandlerPrevented() ? DecisionPolicy.Stop : DecisionPolicy.Run;
    }

    // A sequence's first tick also starts it (NUM-PTR-05): the start runs first.
    private void OnHoldTicked(ButtonHoldEvent tick)
    {
        if (Hold is not { } repeater)
        {
            return;
        }

        if (tick.Start)
        {
            repeater.Started(tick.Event);
        }

        repeater.Ticked(tick.Event);
    }

    // NUM-PTR-02 under ADR 01's consumer-veto row: a press no decision asked about (Server) has started its hold before the
    // consumer's onpointerdown runs here, so a PreventPartHandler() stops the sequence when it arrives, as a boundary does.
    private async Task RunLatePointerDownAsync(ButtonHold repeater, PointerEventArgs e)
    {
        // ADR 05 Amendments 2026-12-01: the veto is read at the handler's first await, while the hold steps on.
        Task consumer = repeater.ConsumerPointerDown.InvokeAsync(e);
        if (e.PartHandlerPrevented())
        {
            await StopHoldAsync().ConfigureAwait(true);
        }

        await consumer.ConfigureAwait(true);
    }

    // The `hold-start` decision, on WebAssembly only: the consumer's declined onpointerdown runs here, before the press
    // focuses the input and ticks, and a PreventPartHandler() there stops the press (NUM-PTR-02).
    private DecisionPolicy DecideHoldStart(EventSnapshot snapshot)
    {
        if (Hold is not { ConsumerPointerDown.IsHandler: true } repeater || Disabled)
        {
            return DecisionPolicy.Run;
        }

        PointerEventArgs args = new()
        {
            Type = snapshot.Type,
            PointerType = snapshot.PointerType ?? string.Empty,
            Detail = snapshot.Detail,
            Buttons = snapshot.Buttons,
            AltKey = snapshot.AltKey,
            CtrlKey = snapshot.CtrlKey,
            MetaKey = snapshot.MetaKey,
            ShiftKey = snapshot.ShiftKey,
        };
        repeater.DecidedPointerDown = true;
        try
        {
            RunSynchronousPart(repeater.ConsumerPointerDown.InvokeAsync(args));
        }
        catch (Exception exception)
        {
            _ = dispatchException(exception);
        }

        return args.PartHandlerPrevented() ? DecisionPolicy.Stop : DecisionPolicy.Run;
    }

    // The `toggle` decision, on WebAssembly only: the part's request runs inside the input's click. Only a request that
    // completes synchronously can refuse the toggle (ADR 04 §3); one that does not keeps it and restores the input later.
    private DecisionPolicy DecideToggle(EventSnapshot snapshot)
    {
        if (ToggleRequest is not { } request)
        {
            return DecisionPolicy.Run;
        }

        Task<bool> task;
        try
        {
            task = request(null, snapshot);
        }
        catch (Exception exception)
        {
            _ = dispatchException(exception);
            return DecisionPolicy.Run;
        }

        if (task.IsCompletedSuccessfully)
        {
            return task.Result ? DecisionPolicy.Run : DecisionPolicy.Stop;
        }

        _ = CompleteToggleAsync(task);
        return DecisionPolicy.Run;
    }

    // The module's report of a toggle the browser already applied (Server, and WebAssembly without a decider).
    private void OnToggled(ButtonToggle toggle)
    {
        if (ToggleRequest is not { } request)
        {
            return;
        }

        try
        {
            _ = CompleteToggleAsync(request(toggle.Checked, toggle.Event));
        }
        catch (Exception exception)
        {
            _ = dispatchException(exception);
        }
    }

    private async Task CompleteToggleAsync(Task<bool> task)
    {
        try
        {
            if (!await task)
            {
                RestoreRequested?.Invoke();
            }
        }
        catch (Exception exception) when (!task.IsCanceled)
        {
            await dispatchException(exception);
        }
    }

    private void RunSynchronousPart(Task task)
    {
        if (!task.IsCompleted)
        {
            _ = ObserveAsync(task);
        }
        else if (task.IsFaulted)
        {
            _ = dispatchException(task.Exception!.GetBaseException());
        }
    }

    private async Task ObserveAsync(Task task)
    {
        try
        {
            await task;
        }
        catch (Exception exception) when (!task.IsCanceled)
        {
            await dispatchException(exception);
        }
    }

    private Task RunConsumerKeyHandlerAsync(KeyboardEventArgs e, AttributeValue consumer, ref DecidedKey? decided)
    {
        // The decider already ran the consumer's handler for the event Blazor dispatches now.
        DecidedKey? pending = decided;
        decided = null;
        if (!consumer.IsHandler || Disabled || (pending is { } key && key == DecidedKey.From(e)))
        {
            return Task.CompletedTask;
        }

        return consumer.InvokeAsync(e);
    }

    private void InspectConsumerAttribute(string key, object? rawValue)
    {
        bool keyDown = IsKeyDown(key);
        bool click = IsClick(key);
        bool pointerDown = Hold is not null && IsPointerDown(key);
        if (!keyDown && !click && !pointerDown && !IsKeyUp(key))
        {
            return;
        }

        AttributeValue value = AttributeValue.FromObject(rawValue);
        if (!MergeProps.IsHandler(key, value))
        {
            return;
        }

        if (pointerDown)
        {
            Hold!.ConsumerPointerDown = value;
        }
        else if (click)
        {
            consumerClick = value;
        }
        else if (keyDown)
        {
            consumerKeyDown = value;
        }
        else
        {
            consumerKeyUp = value;
        }
    }

    /// <summary>The click a decision ran the consumer's handler for, matched against Blazor's dispatch of it.</summary>
    private readonly record struct DecidedClick(long Detail, bool AltKey, bool CtrlKey, bool MetaKey, bool ShiftKey)
    {
        public static DecidedClick From(MouseEventArgs e) => new(e.Detail, e.AltKey, e.CtrlKey, e.MetaKey, e.ShiftKey);
    }

    /// <summary>The key event a decision ran the consumer's handler for, matched against Blazor's dispatch of it.</summary>
    private readonly record struct DecidedKey(string Key, string Code, bool AltKey, bool CtrlKey, bool MetaKey, bool ShiftKey)
    {
        public static DecidedKey From(KeyboardEventArgs e) => new(e.Key, e.Code, e.AltKey, e.CtrlKey, e.MetaKey, e.ShiftKey);
    }

    /// <summary>The members only some parts set, made on first set.</summary>
    private sealed class Extensions
    {
        public Func<bool?, EventSnapshot, Task<bool>>? ToggleRequest { get; set; }

        public Action? RestoreRequested { get; set; }

        public Func<Task>? ToggleSettler { get; set; }

        public ButtonHold? Hold { get; set; }
    }
}
