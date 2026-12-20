using System.Linq.Expressions;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Forms;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// Base UI's Field.Control (field/control/FieldControl.tsx), which Input renders unchanged (input/Input.tsx:13-18): one
// behavior under two sealed parts (ADR 08 Amendments 2026-10-22; ADR 16 rule 10; the ButtonBehavior pattern).
// - The control-id claim (FFI-ALG-07): the rendered id is the scope's control id, else the consumer's, else the control's
//   own generated id (FLD-API-20, FLD-DOM-08, FFI-FRM-34/36); registered after the render (FFI registration row).
// - Registration (FLD-FRM-01, FFI-ALG-12, FFI-FRM-33): after a render that changed the id, the name, the serialized value or
//   the enabled state; value String(value) when controlled, the element's live value as the form value.
// - Value ownership (ADR 05 Amendments 2026-10-18 item 1: the mode is fixed at the first parameter set): C# renders the
//   value until the form module attaches; from then on the module owns the element's value and default value (the value
//   design point, chosen by the user 2026-10-22), so a controlled edit the consumer does not apply is reverted (FLD-API-15) and a
//   changed default keeps the user's edit (FFI-EDGE-06/07).
// - The module owns the input, change, blur and keydown listeners and reports value and validity in one message per event
//   (ADR 04 Amendments 2026-10-18; M2 plan, settled); the consumer's oninput, onblur and onkeydown run from the report,
//   before the part's logic, so PreventPartHandler() vetoes on both render modes (FLD-EVT-09, FLD-KEY-04). It reports focus
//   too (FLD-FOC-01; ADR 04 Amendments 2026-12-16), without the value; a consumer's onfocus stays a Blazor handler, which
//   the pipeline chains with the part's.
// - FLD-EVT-01..07: onValueChange first; uncontrolled: dirty and filled, then (not canceled, not prevented) clearErrors and
//   change; an uncontrolled native edit commits despite Cancel() (ADR 05 Amendments 2026-10-18 item 2); controlled: the
//   reactions follow String(value) after the render (FLD-EVT-06).
// - FFI-ALG-13 focus ownership; FFI-ALG-16 Enter (the 0 ms task is the module's, settled by the orchestrator 2026-10-22); FLD-FRM-17/FFI-FRM-32 the
//   blur re-commit after the render (ADR 01 decision 3 amendment).
// - ADR 05 Amendments 2026-10-22: EditContext participation.
/// <summary>The behavior of a field control: what <see cref="FieldControl"/> and <see cref="Input"/> share.</summary>
internal sealed class FieldControlBehavior : IDisposable, IFieldControlSource
{
    /// <summary>Represents the event the form module reports a value change for.</summary>
    public const string InputEvent = "oninput";

    /// <summary>Represents the event the form module reports a blur for.</summary>
    public const string BlurEvent = "onblur";

    /// <summary>Represents the event the form module reports a keydown for.</summary>
    public const string KeyDownEvent = "onkeydown";

    private const string FocusEvent = "onfocus";

    private readonly Action stateHasChanged;
    private readonly Func<Action, Task> invoke;
    private readonly Func<Exception, Task> dispatchException;
    private readonly FieldConsumerHandlers consumerHandlers = new(InputEvent, BlurEvent, KeyDownEvent);
    private readonly Controlled<string?> controlled;
    private readonly FieldValidationInput validationInput;
    private readonly EditContextParticipation participation;
    private readonly Func<object?> getValue;
    private readonly Func<Task> refresh;
    private readonly Action<string?, NativeValidity> applyState;
    private readonly Action fieldChanged;
    private readonly Action<FormControlReport> reported;
    private readonly IJSRuntime jsRuntime;
    private readonly string ownId;
    private readonly TaskCompletionSource attachedSource = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly RefreshRequests refreshes = new();
    private FieldRootContext? fieldScope;
    private FieldItemContext? item;
    private LabelableScope? scope;
    private readonly IFormScope formless;
    private IFormScope form;
    private FieldControlParameters parameters;
    private string? lastValue;
    private string? renderedValue;
    private bool valueFrozen;
    private bool claimRegistered;
    private bool hadExplicitId;
    private FieldControlRegistration? sentRegistration;
    private bool registered;
    private FormTwin? twin;
    private TwinHandle<FormOptions>? handle;
    private FormOptions? sentOptions;
    private int revision;
    private int valueRevision;
    private int receivedInput;
    private bool rollback;
    private bool syncPending;
    private string? syncedSerialized;
    private bool serializedKnown;
    private string? defaultValueSynced;
    private bool previousDisabled;
    private bool enterPending;
    private int enterSubmitCount;
    private string? blurValue;
    private bool blurPending;
    private string? reactedSerialized;
    private WaitingCommit? waitingCommit;
    private string? commitProbe;
    private RenderTurn? turn;
    private Task? heldEdit;
    private int lastEdit;
    private RenderKey renderedKey;
    private bool rendered;
    private bool initialized;
    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="FieldControlBehavior"/> class.</summary>
    /// <param name="componentName">The part's name, used in development warnings.</param>
    /// <param name="ownId">The id the control renders when neither its field nor the consumer gives one.</param>
    /// <param name="formless">The form scope of the runtime's fields outside a form.</param>
    /// <param name="jsRuntime">The runtime the twin imports the form module through.</param>
    /// <param name="logger">The part's logger, which receives development warnings.</param>
    /// <param name="stateHasChanged">Renders the part again.</param>
    /// <param name="invoke">Runs an action on the renderer's dispatcher.</param>
    /// <param name="dispatchException">Routes an exception to the part's error boundary.</param>
    public FieldControlBehavior(string componentName, string ownId, IFormScope formless, IJSRuntime jsRuntime, ILogger logger, Action stateHasChanged, Func<Action, Task> invoke, Func<Exception, Task> dispatchException)
    {
        this.ownId = ownId;
        this.formless = formless;
        form = formless;
        this.jsRuntime = jsRuntime;
        this.stateHasChanged = stateHasChanged;
        this.invoke = invoke;
        this.dispatchException = dispatchException;
        controlled = new Controlled<string?>(componentName, logger: logger);
        validationInput = new FieldValidationInput(input => SendOptions(input.Reinstalling));
        participation = new EditContextParticipation(OnEditContextMessages);
        getValue = () => lastValue;
        refresh = RefreshSharedAsync;
        applyState = ApplyState;
        fieldChanged = OnFieldChanged;
        reported = report => _ = invoke(() => Observe(HandleReportAsync(report)));
    }

    private bool EffectiveDisabled => (fieldScope?.Disabled ?? false) || parameters.Disabled;

    // FLD-API-15, FLD-EDGE-10: String(value), `undefined` for null.
    private string? Serialized => controlled.IsControlled ? controlled.Value : null;

    // FLD-API-18, ADR 05 Amendments 2026-10-22: the control's own name, else the EditContext identifier's field name.
    private string? OwnName => parameters.Name ?? participation.FieldName;

    // ADR 16 rule 6 (audit F12): the module reports the control's events only while something reads them: a field, a form (its
    // error for the control's name, FLD-FRM-18), an EditContext, a consumer value (FLD-API-15), a callback or a handler the
    // module's reports run.
    private bool ListensForEvents => fieldScope is not null
        || !ReferenceEquals(form, formless)
        || participation.IsActive
        || controlled.IsControlled
        || parameters.OnValueChange.HasDelegate
        || parameters.ValueChanged.HasDelegate
        || consumerHandlers.Has(InputEvent)
        || consumerHandlers.Has(BlurEvent)
        || consumerHandlers.Has(KeyDownEvent);

    // ADR 04 Amendments 2026-12-16: a Blazor handler on the element sends the element's whole value with every event, so the part
    // renders its own only to chain it with the consumer's.
    private bool HasConsumerFocus => parameters.AdditionalAttributes is { } attributes
        && attributes.TryGetValue(FocusEvent, out object? value)
        && MergeProps.IsHandler(FocusEvent, AttributeValue.FromObject(value));

    private string? IdParameter => parameters.AdditionalAttributes is not null && parameters.AdditionalAttributes.TryGetValue("id", out object? value) && value is string text ? text : null;

    /// <summary>Gets a value indicating whether the consumer owns the value.</summary>
    /// <value>Fixed at the first parameter set.</value>
    public bool IsControlled => controlled.IsControlled;

    /// <summary>Gets a task that completes when the form module is attached to the element.</summary>
    /// <value>The attach task, for the fixtures.</value>
    public Task TwinAttached => attachedSource.Task;

    // FFI-FRM-04 (audit F4): an uncontrolled element's value is the user's; the module writes C#'s value only for a consumer's
    // value that differs from the one the element last reported, or a changed default value, until the module answers. The
    // second review of ADR 05 Amendments 2026-12-03, item B: a consumer's value is also behind while the registration the
    // field validates carries an earlier one, until the after-render (or a commit's reaction) registers it.
    /// <inheritdoc />
    bool? IFieldControlSource.ElementBehind => syncPending
        || (controlled.IsControlled
            ? (controlled.Value is { } value && !string.Equals(value, lastValue, StringComparison.Ordinal))
                || (registered && !string.Equals(sentRegistration!.Value as string, controlled.Value, StringComparison.Ordinal))
            : !string.Equals(parameters.DefaultValue, defaultValueSynced, StringComparison.Ordinal));

    // FLD-STA-03: the field's state with `disabled = fieldDisabled || disabledProp`; outside a field, the default state.
    /// <summary>Gets the control's state.</summary>
    /// <value>The field's snapshot with the control's effective disabled state.</value>
    public FieldStateSnapshot Snapshot => (fieldScope?.State ?? FieldStateSnapshot.Default) with { Disabled = EffectiveDisabled };

    /// <inheritdoc />
    public void Dispose()
    {
        if (disposed)
        {
            return;
        }

        disposed = true;
        DropWaitingCommit();
        refreshes.Release();
        Unmount();
        participation.Dispose();
        fieldScope?.RemoveListener(fieldChanged);
        if (twin is not null)
        {
            twin.ControlReported -= reported;
            _ = twin.DisposeAsync().AsTask();
            twin = null;
            handle = null;
        }
    }

    /// <summary>Reads the value parameter of a parameter set; called before the part's parameters are applied.</summary>
    /// <param name="parameterView">The parameters.</param>
    public void SetParameters(ParameterView parameterView)
    {
        bool supplied = parameterView.TryGetValue(nameof(FieldControl.Value), out string? value);
        controlled.Update(supplied, value, false, null);
    }

    /// <summary>Takes the cascaded scopes; called once, when the part initializes.</summary>
    /// <param name="fieldContext">The nearest field, or <see langword="null"/>.</param>
    /// <param name="itemContext">The nearest item, or <see langword="null"/>.</param>
    public void Initialize(FieldRootContext? fieldContext, FieldItemContext? itemContext)
    {
        fieldScope = fieldContext;
        item = itemContext;
        scope = fieldScope is null ? null : FieldItemContext.LabelableOf(fieldScope, item);
        fieldScope?.AddListener(fieldChanged);
    }

    /// <summary>Applies the part's parameters; called on every parameter set.</summary>
    /// <param name="next">The parameters.</param>
    /// <param name="formScope">The cascaded form scope, or <see langword="null"/>.</param>
    public void SetParameters(FieldControlParameters next, IFormScope? formScope)
    {
        bool first = !initialized;
        initialized = true;
        parameters = next;
        form = fieldScope?.Form ?? formScope ?? formless;
        consumerHandlers.Set(next.AdditionalAttributes);
        participation.Update(next.EditContext, next.ValueExpression);
        if (first)
        {
            // The live value before any report: what the first render shows.
            lastValue = controlled.IsControlled ? controlled.Value : next.DefaultValue ?? string.Empty;
            previousDisabled = EffectiveDisabled;
        }
    }

    /// <summary>Determines whether the consumer's handler for an event is rendered on the element.</summary>
    /// <param name="eventName">The event's attribute name in lowercase.</param>
    /// <returns><see langword="false"/> for the events whose consumer handlers run from the module's reports.</returns>
    public bool ForwardsConsumerHandler(string eventName) => !consumerHandlers.Declines(eventName);

    /// <summary>Adds the control's attributes to a render.</summary>
    /// <param name="attributes">The part-supplied attributes.</param>
    /// <param name="onFocus">The part's focus handler, rendered only beside a consumer's.</param>
    public void AddAttributes(AttributeList attributes, EventCallback onFocus)
    {
        rendered = true;
        turn?.Rendered();
        renderedKey = CurrentKey();
        if (!valueFrozen)
        {
            renderedValue = controlled.IsControlled ? controlled.Value : parameters.DefaultValue;
        }

        if (renderedKey.Name is { } name)
        {
            attributes.Set("name", name);
        }

        if (renderedKey.Disabled)
        {
            attributes.Set("disabled", true);
        }

        if (renderedKey.LabelId is { } labelId)
        {
            attributes.Set("aria-labelledby", labelId);
        }

        if (parameters.AutoFocus)
        {
            attributes.Set("autofocus", true);
        }

        if (renderedValue is not null)
        {
            attributes.Set("value", renderedValue);
        }

        if (HasConsumerFocus)
        {
            attributes.Set(FocusEvent, onFocus);
        }
    }

    // FLD-DOM-08 (the resolved id, not the consumer's, until registration), FLD-ARIA-02 (the consumer's ids composed with the
    // scopes' description ids) and FLD-ARIA-03 (`aria-invalid="true"` wins while invalid): attributes the document makes
    // part-owned, so they win over the consumer here (ADR 02 Amendments 2026-10-21, the human check of Rendering/CONTEXT.md).
    /// <summary>Adjusts the merged attributes: the resolved id, the composed description ids and the invalid state.</summary>
    /// <param name="attributes">The merged attributes.</param>
    public void FinishAttributes(AttributeList attributes)
    {
        attributes.Set("id", renderedKey.Id);
        if (fieldScope is null)
        {
            return;
        }

        string? consumer = attributes.TryGetValue("aria-describedby", out AttributeValue current) && current.TryGetValue(out string text) ? text : null;
        string? describedBy = scope!.DescribedBy(consumer);
        if (describedBy is null)
        {
            attributes.Remove("aria-describedby");
        }
        else
        {
            attributes.Set("aria-describedby", describedBy);
        }

        if (renderedKey.AriaInvalid)
        {
            attributes.Set("aria-invalid", "true");
        }
    }

    /// <summary>Runs the work that follows a render: the id claim, the registration, the module and the controlled value.</summary>
    /// <param name="element">The rendered element, or <see langword="null"/> under a substitute callback.</param>
    /// <returns>A task that completes when the module has the options.</returns>
    public async Task AfterRenderAsync(ElementReference? element)
    {
        if (!parameters.Enabled)
        {
            Unmount();
            if (handle is { } released)
            {
                handle = null;
                sentOptions = null;
                valueFrozen = false;
                refreshes.AnswerAll();
                await released.DisposeAsync().ConfigureAwait(true);
            }

            return;
        }

        if (fieldScope is not null)
        {
            fieldScope.Validation.InputRef = validationInput;
            validationInput.ControlId = renderedKey.Id;
        }

        // The review of ADR 05 Amendments 2026-12-03, item 3: the batch closes before the module's update is awaited, so the
        // parts hear of this render's reactions (dirty, filled, a verdict) without waiting for that update's round trip.
        using (fieldScope?.Batch())
        {
            ClaimControlId();
            Register();
            SyncDisabled();
            SyncFilledOnRender();
            SyncControlledValue();
        }

        if (waitingCommit is { Recommit: true, Revision: 0 } recommit && handle is not null)
        {
            // A blur handler's normalization waits for its state, which rides on this render's update (the render the
            // normalization caused, or a later one): it asks for a sync and carries the value, which the module reads from a
            // detached copy when the input does not show it. No message is added.
            revision++;
            recommit.Revision = revision;
            commitProbe = recommit.Normalized;
        }

        await AttachOrUpdateAsync(element).ConfigureAwait(true);
    }

    /// <summary>Acquires the field's focused flag for the control.</summary>
    /// <param name="e">The focus event.</param>
    public void HandleFocus(FocusEventArgs e) => fieldScope?.SetFocused(this, true, EffectiveDisabled);

    // DP6 (settled by the orchestrator 2026-10-22 under ADR 04 §3's one-way contract): a commit no event started reads the control's state from a fresh report.
    // Audit F11: each request is answered in request order (RefreshRequests).
    private Task RefreshAsync() => RefreshAsync(shared: false);

    // The registration's refresh: a form's submission or FieldRoot.ValidateAsync waits on it (RefreshRequests.Release).
    private Task RefreshSharedAsync() => RefreshAsync(shared: true);

    private Task RefreshAsync(bool shared)
    {
        if (handle is null)
        {
            return Task.CompletedTask;
        }

        revision++;
        Task answered = shared ? refreshes.AddShared(revision) : refreshes.Add(revision);
        SendOptions();
        return answered;
    }

    private RenderKey CurrentKey()
    {
        string renderedId = RenderedId();
        bool disabled = EffectiveDisabled;
        if (fieldScope is null)
        {
            return new RenderKey(Snapshot, renderedId, OwnName, disabled, null, null, false);
        }

        FieldStateSnapshot snapshot = Snapshot;
        return new RenderKey(
            snapshot,
            renderedId,
            fieldScope.Name ?? OwnName,
            disabled,
            scope!.Label.Id,
            scope.DescribedBy(null),
            fieldScope.State.Valid == false && !fieldScope.Disabled && !disabled);
    }

    // FFI-ALG-07 `rendered id = (enabled ? scope.controlId : undefined) ?? idProp ?? ownId`.
    private string RenderedId() => (scope is not null ? scope.ControlId : null) ?? IdParameter ?? ownId;

    // FFI-ALG-07, post-render.
    private void ClaimControlId()
    {
        if (scope is null)
        {
            return;
        }

        string? explicitId = IdParameter;
        string next;
        if (explicitId is not null)
        {
            hadExplicitId = true;
            next = explicitId;
        }
        else if (hadExplicitId)
        {
            next = ownId;
        }
        else
        {
            scope.ResetControlId();
            return;
        }

        claimRegistered = true;
        scope.RegisterControlId(this, next);
    }

    // FLD-FRM-01, FFI-ALG-12 control side; enabled = !disabled. The final review of ADR 05 Amendments 2026-12-03, item 1: a
    // control that no longer renders (Enabled false, or disposed) never registers, whatever work of it ends late.
    private void Register()
    {
        if (fieldScope is null || disposed || !parameters.Enabled)
        {
            return;
        }

        if (EffectiveDisabled)
        {
            if (registered)
            {
                registered = false;
                sentRegistration = null;
                fieldScope.RegisterControl(this, null);
            }

            return;
        }

        FieldControlRegistration next = new(RenderedId(), OwnName, Serialized, getValue, RenderedId(), refresh, applyState, Identifier: participation.Identifier);
        if (registered && next == sentRegistration)
        {
            return;
        }

        registered = true;
        sentRegistration = next;
        fieldScope.RegisterControl(this, next);
    }

    // FFI-FRM-04, FFI-EDGE-07 (design point F2 of M2 track 2, settled by the orchestrator 2026-10-23): the state the module read in the
    // form's submit task, applied before the form validates.
    private void ApplyState(string? value, NativeValidity validity)
    {
        if (value is not null)
        {
            lastValue = value;
        }

        validationInput.Report(validity);
    }

    // FFI-ALG-13 `useSetFieldFocused` effect on `disabled`: release, then ask the module whether the element has focus.
    private void SyncDisabled()
    {
        bool disabled = EffectiveDisabled;
        if (disabled == previousDisabled)
        {
            return;
        }

        previousDisabled = disabled;
        fieldScope?.SetFocused(this, false, disabled);
    }

    // FLD-STA-13: after the first render, the filled flag from the value the element shows.
    private void SyncFilledOnRender()
    {
        if (fieldScope is null || serializedKnown)
        {
            return;
        }

        serializedKnown = true;
        syncedSerialized = Serialized;
        reactedSerialized = Serialized;
        defaultValueSynced = parameters.DefaultValue;
        string? current = Serialized ?? lastValue;
        if (current is not null)
        {
            fieldScope.SetFilled(current.Length > 0);
        }
    }

    // FLD-EVT-06, FLD-STA-13/14: a change of String(value) runs clearErrors, setDirty and change once, after the render; a
    // change of the default value recomputes filled from the element. Both need the element's state after the module
    // applied the value, unless a report already carried it.
    private void SyncControlledValue()
    {
        string? serialized = Serialized;
        bool valueChanged = controlled.IsControlled && !string.Equals(serialized, syncedSerialized, StringComparison.Ordinal);
        bool defaultChanged = !controlled.IsControlled && !string.Equals(parameters.DefaultValue, defaultValueSynced, StringComparison.Ordinal);
        if (!valueChanged && !defaultChanged)
        {
            return;
        }

        syncedSerialized = serialized;
        defaultValueSynced = parameters.DefaultValue;
        if (valueChanged && (handle is null || string.Equals(serialized, lastValue, StringComparison.Ordinal)))
        {
            // The element already shows the value (a reported edit the consumer applied, or no module yet).
            RunControlledSequence(serialized);
            return;
        }

        if (handle is null)
        {
            return;
        }

        syncPending = true;
        revision++;
    }

    private void RunControlledSequence(string? serialized)
    {
        if (serialized is not null)
        {
            // The second review, item 1b: a commit still waiting for an earlier value ran before this change in Base UI. The
            // final review, item 4: until that commit has its values' states, this reaction waits, and the commit reacts to
            // the current value once it has run.
            if (waitingCommit is { } waiting && !string.Equals(serialized, waiting.Value, StringComparison.Ordinal))
            {
                if (!waiting.Ready)
                {
                    return;
                }

                RunWaitingCommit();
                if (string.Equals(reactedSerialized, serialized, StringComparison.Ordinal))
                {
                    return;
                }
            }

            reactedSerialized = serialized;
        }

        lastValue = serialized ?? lastValue;
        if (fieldScope is null)
        {
            // FLD-FRM-18: a field-less control inside a form still clears the form's error for its own name.
            if (serialized is not null)
            {
                form.ClearErrors(OwnName);
                participation.NotifyChanged();
            }

            return;
        }

        if (serialized is null)
        {
            return;
        }

        using FieldRootContext.BatchScope batch = fieldScope.Batch();
        fieldScope.SetFilled(serialized.Length > 0);
        fieldScope.ClearErrors();
        fieldScope.SetDirty(!Equals(serialized, fieldScope.ValidityData.InitialValue ?? string.Empty));
        participation.NotifyChanged();
        fieldScope.Validation.Change(serialized);
        RunBlurRecommit(serialized);
    }

    // FLD-FRM-17, FFI-FRM-32: in onBlur mode a controlled value normalised after the blur is validated once more, unless it
    // went back to the initial value (ADR 01 decision 3 amendment: the render boundary does the microtask's job). The review
    // of ADR 05 Amendments 2026-12-03: only the value the consumer's blur handler left (blurValue) is the normalization; a
    // later value the user typed is its own change's to validate.
    private void RunBlurRecommit(string? current)
    {
        if (!blurPending)
        {
            return;
        }

        blurPending = false;
        if (current is not null && string.Equals(current, blurValue, StringComparison.Ordinal) && !Equals(current, fieldScope!.ValidityData.InitialValue ?? string.Empty))
        {
            fieldScope.Observe(fieldScope.Validation.CommitAsync(current));
        }
    }

    // ADR 05 Amendments 2026-12-03: Base UI reacts to a consumer's value in the commit that stores it and commits the value its
    // input shows, which is the consumer's. The port reacts after the render that shows it (SyncControlledValue), a round trip
    // after the event on Server, so a commit (a blur, Enter) runs the reaction it finds still owed first, for the value C#
    // holds, and commits that value. A later change reacts after it.
    /// <summary>Runs now the reaction a consumer's value is still owed, unless a later value has been reacted to.</summary>
    /// <param name="value">The consumer's value the commit validates.</param>
    private void FlushControlledReaction(string value)
    {
        if (fieldScope is null)
        {
            return;
        }

        bool recorded = string.Equals(value, syncedSerialized, StringComparison.Ordinal);
        if (recorded ? !syncPending : string.Equals(syncedSerialized, Serialized, StringComparison.Ordinal))
        {
            // Reacted to already, or a later value has been recorded since.
            return;
        }

        syncedSerialized = value;
        if (string.Equals(value, Serialized, StringComparison.Ordinal))
        {
            // The sync the after-render asked for would have run this reaction.
            syncPending = false;
        }

        // The second review, item B: the after-render registers the value before its reaction, and a form's submission
        // validates the registration.
        using FieldRootContext.BatchScope batch = fieldScope.Batch();
        Register();
        RunControlledSequence(value);
    }

    // A commit of a consumer's value the input does not show yet (C# set it after the user's last edit): the value is
    // written, and its native state read, before the reaction and the commit; the refreshes are answered in request order.
    // The second review, item 1b: a commit superseded while it waits runs as Base UI ran it, before the later change.
    private async Task CommitWhenShownAsync(string value)
    {
        WaitingCommit waiting = StartWaitingCommit(value, null, blur: false);
        await waiting.Answered.ConfigureAwait(true);
        if (disposed || fieldScope is null || !ReferenceEquals(waitingCommit, waiting))
        {
            return;
        }

        RunWaitingCommit();
    }

    // The value a commit validates (Base UI's input value): the consumer's value as C# holds it, else the element's.
    private void CommitCurrent(string? held, bool shown, FormControlReport report)
    {
        RunWaitingCommit();
        if (held is null)
        {
            fieldScope!.Observe(fieldScope.Validation.CommitAsync(report.Value ?? lastValue ?? string.Empty));
            return;
        }

        if (!shown)
        {
            fieldScope!.Observe(CommitWhenShownAsync(held));
            return;
        }

        FlushControlledReaction(held);
        fieldScope!.Observe(fieldScope.Validation.CommitAsync(held));
    }

    // The reviews of ADR 05 Amendments 2026-12-03 (item 1b; the final review's items 2-5): Base UI ran a waiting commit at its
    // event, against the input showing the consumer's value, after that value's change and before any later change or
    // commit. The commit starts its refresh with the value it holds (CommitValue), and the module answers with the state of
    // that value and of C#'s value at the refresh: the sync's own when the element shows it, else a `commit` report read from
    // a detached copy of the input (ADR 04 Amendments 2026-12-03). It is ready once that answer arrived; until then a later
    // value's reaction waits (RunControlledSequence), and so does a later commit (HandleReportAsync).
    private WaitingCommit StartWaitingCommit(string value, string? normalized, bool blur)
    {
        commitProbe = value;
        Task answered = RefreshAsync();
        commitProbe = null;
        WaitingCommit waiting = new(value, normalized, blur, answered, revision) { Ready = answered.IsCompleted };
        waiting.Record(lastValue, validationInput.State);
        waitingCommit = waiting;
        return waiting;
    }

    // The waiting commit runs as Base UI ran it: its value's owed change and its commit, against that value's state; then, for
    // a blur, the handler's normalization (FLD-FRM-17): its change and its recommit against its own state. The current
    // value's own reaction follows.
    private void RunWaitingCommit()
    {
        // The last review of ADR 05 Amendments 2026-12-03, item 2: a commit runs only once its states have arrived; what
        // comes after it waits (RunControlledSequence, HandleReportAsync).
        if (waitingCommit is not { Ready: true } waiting)
        {
            return;
        }

        waitingCommit = null;
        if (disposed || fieldScope is null || !parameters.Enabled)
        {
            waiting.Finish();
            return;
        }

        NativeValidity live = validationInput.State;
        try
        {
            if (!waiting.Recommit)
            {
                validationInput.Swap(waiting.ValueState ?? live);
                ReactTo(waiting.Value);
                fieldScope.Observe(fieldScope.Validation.CommitAsync(waiting.Value));
            }

            if (waiting.Blur)
            {
                blurPending = false;
                if (waiting.Normalized is { } normalized)
                {
                    blurValue = normalized;
                    blurPending = true;
                    validationInput.Swap(waiting.NormalizedState ?? live);
                    if (string.Equals(reactedSerialized, normalized, StringComparison.Ordinal))
                    {
                        RunBlurRecommit(normalized);
                    }
                    else
                    {
                        ReactTo(normalized);
                    }
                }
            }
        }
        finally
        {
            validationInput.Swap(live);
        }

        ReactToCurrentValue();
        waiting.Finish();
    }

    // A commit that ends with its control (Unmount, Dispose) is not run; whatever waits on it goes on.
    private void DropWaitingCommit()
    {
        if (waitingCommit is { } waiting)
        {
            waitingCommit = null;
            waiting.Finish();
        }
    }

    // The change a value is owed: for the current value, recorded and registered as the after-render's reaction is; for a
    // value a later one superseded, replayed while the element shows the later value, which lastValue keeps.
    private void ReactTo(string value)
    {
        if (string.Equals(reactedSerialized, value, StringComparison.Ordinal))
        {
            return;
        }

        if (string.Equals(value, Serialized, StringComparison.Ordinal))
        {
            syncedSerialized = value;
            syncPending = false;
            using FieldRootContext.BatchScope batch = fieldScope!.Batch();
            Register();
            RunControlledSequence(value);
            return;
        }

        string? shown = lastValue;
        RunControlledSequence(value);
        lastValue = shown;
    }

    // After a waiting commit, the current value's own change runs against its own state: now when the element shows it (a
    // reaction that waited), else once the module answers for it, as the after-render asks; a pending sync already owes it.
    private void ReactToCurrentValue()
    {
        if (Serialized is not { } current || string.Equals(reactedSerialized, current, StringComparison.Ordinal) || syncPending)
        {
            return;
        }

        syncedSerialized = current;
        if (handle is null || string.Equals(lastValue, current, StringComparison.Ordinal))
        {
            RunControlledSequence(current);
            return;
        }

        syncPending = true;
        revision++;
        SendOptions();
    }

    private async Task AttachOrUpdateAsync(ElementReference? element)
    {
        FormOptions options = Options();
        if (handle is not null)
        {
            if (options != sentOptions)
            {
                sentOptions = KeptAsSent(options);
                await handle.UpdateAsync(options).ConfigureAwait(true);
            }

            return;
        }

        if (twin is null)
        {
            twin = new FormTwin(jsRuntime);
            twin.ControlReported += reported;
        }

        sentOptions = KeptAsSent(options);

        // Frozen from the attach call on, as TabsIndicator's values are: the module reports text typed before it attached inside
        // the attach, so on Server the consumer's render of that text can run before the answer, and its `value` would land on
        // what the user typed since. A later value reaches the module as an update, behind the attach.
        valueFrozen = true;
        receivedInput = 0;
        if (element is { } reference)
        {
            handle = await twin.AttachAsync(reference, options).ConfigureAwait(true);
        }
        else
        {
            try
            {
                handle = await twin.AttachOrThrowAsync(renderedKey.Id, options).ConfigureAwait(true);
            }
            catch (JSException)
            {
                // A substitute that renders no element leaves nothing to attach to; the next render tries again.
                sentOptions = null;
                valueFrozen = false;
                return;
            }
        }

        attachedSource.TrySetResult();
    }

    // Audit F15: a reinstall of the field's own message is sent even with equal options; the module installs the message on
    // every update.
    private void SendOptions(bool force = false)
    {
        if (handle is null)
        {
            return;
        }

        FormOptions options = Options();
        if (options == sentOptions && !force)
        {
            return;
        }

        sentOptions = KeptAsSent(options);
        Observe(handle.UpdateAsync(options).AsTask());
    }

    // The review of the field and form audit, item 5: a rollback is sent once. The options kept as sent are those without
    // it, which the next render's options equal, so no update follows only to clear the flag.
    // ADR 04 Amendments 2026-12-03: a waiting commit's value is sent once, with its refresh, the same way.
    private FormOptions KeptAsSent(FormOptions options)
    {
        if (!rollback && commitProbe is null)
        {
            return options;
        }

        rollback = false;
        commitProbe = null;
        return Options();
    }

    private FormOptions Options() => new()
    {
        Control = new FormControlOptions
        {
            FormId = form.FormToken,
            CustomValidity = validationInput.OwnMessage,
            Controlled = controlled.IsControlled,
            Value = controlled.IsControlled ? controlled.Value : null,
            ValueRevision = controlled.IsControlled ? valueRevision : 0,
            Rollback = rollback,
            DefaultValue = controlled.IsControlled ? null : parameters.DefaultValue,
            CommitValue = commitProbe,
            Revision = revision,
            ReportKeys = consumerHandlers.Has(KeyDownEvent),
            Disabled = EffectiveDisabled,
            AutoFocus = parameters.AutoFocus,
            ReportEvents = ListensForEvents,
            ReportFocus = fieldScope is not null && !HasConsumerFocus,
        },
    };

    private async Task HandleReportAsync(FormControlReport report)
    {
        if (disposed)
        {
            return;
        }

        // Issue 550: the module sends its last edit again when the connection took it or the answer to its call, and the edit
        // is made once; its answer, an update, is sent again by the twin when the connection took it (decision record 21). The
        // module numbers the edits of every control of the page from one line, so the handle of an element the part was given
        // numbers after the old one's (the review of the issue 549 fixes, 2026-12-20, finding 3); a report without a number is
        // not the module's.
        if (report.Revision != 0 && string.Equals(report.Type, "input", StringComparison.Ordinal))
        {
            if (report.Revision <= receivedInput)
            {
                return;
            }

            receivedInput = report.Revision;
        }

        if (string.Equals(report.Type, "commit", StringComparison.Ordinal))
        {
            // ADR 04 Amendments 2026-12-03: the state of a value a waiting commit validates, which the element does not show.
            waitingCommit?.Record(report.Value, report.Validity);
            return;
        }

        if (report.Value is not null)
        {
            lastValue = report.Value;
        }

        if (report.Validity is { } validity)
        {
            validationInput.Report(validity);
        }

        // The last review of ADR 05 Amendments 2026-12-03, item 3: an Enter's deferred commit compares the form's submission
        // count with the one at its keydown, so the count is the event's, whatever the keydown waits for below.
        int submitCount = form.SubmitCount;
        if (heldEdit is { IsCompleted: false } held && StartsCommit(report))
        {
            // An edit whose answer a busy circuit holds back (RenderTurn): the commit validates the value it leaves.
            await held.ConfigureAwait(true);
            if (disposed)
            {
                return;
            }
        }

        bool waited = false;
        while (waitingCommit is { Ready: false } earlier && StartsCommit(report))
        {
            // The final review of ADR 05 Amendments 2026-12-03, item 4: Base UI ran the waiting commit first, so a later blur
            // or Enter waits for its states, then reads the element as that answer left it. The last review, item 2: and
            // for any commit started meanwhile by an event queued before it.
            await earlier.Done.ConfigureAwait(true);
            if (disposed)
            {
                return;
            }

            waited = true;
        }

        if (waited)
        {
            report = report with { Value = lastValue };
        }

        switch (report.Type)
        {
            case "input":
                await HandleInputAsync(report).ConfigureAwait(true);
                break;
            case "blur":
                await HandleBlurAsync(report).ConfigureAwait(true);
                break;
            case "keydown":
                await HandleKeyDownAsync(report, submitCount).ConfigureAwait(true);
                break;
            case "enter":
                HandleEnter(report);
                break;
            case "sync":
                HandleSync(report);
                break;
            case "focus":
                fieldScope?.SetFocused(this, true, EffectiveDisabled);
                break;
        }
    }

    // FLD-EVT-01..05/07, FLD-FRM-18, ADR 05 Amendments 2026-10-18 item 2. ADR 04 Amendments 2026-11-18 decision 6, widened to
    // the form module (Amendments 2026-12-01): once the consumer's callbacks have run, C#'s value answers this report's input
    // revision, which the next update echoes; an earlier update rendered meanwhile still carries the previous revision.
    // The review of ADR 05 Amendments 2026-12-03, item 4: the consumer's oninput handler, OnValueChange and the binding
    // callback are waited for up to their synchronous part (ADR 05 Amendments 2026-12-01, which listed this part as not yet
    // covered; ADR 04 §3 for the handler's veto), so an uncontrolled edit's validation runs in its own report's work, ahead
    // of a blur reported after it, as Base UI's synchronous onChange does. A rest is observed.
    private async Task HandleInputAsync(FormControlReport report)
    {
        string value = report.Value ?? string.Empty;
        if (consumerHandlers.RunSynchronousPart(InputEvent, new ChangeEventArgs { Value = value }, dispatchException))
        {
            valueRevision = Math.Max(valueRevision, report.Revision);
            return;
        }

        ChangeEventDetails details = new(EventReason.None, report.Event);
        await SynchronousPart(parameters.OnValueChange.InvokeAsync(new ValueChangeEventArgs<string>(value, details))).ConfigureAwait(true);
        bool canceled = details.IsCanceled;
        if (controlled.IsControlled)
        {
            if (!canceled)
            {
                await SynchronousPart(parameters.ValueChanged.InvokeAsync(value)).ConfigureAwait(true);
            }

            // A busy circuit runs the consumer's render after this point (RenderTurn), so its value is read once that render ran;
            // an edit a later one overtook meanwhile is left to the later edit's comparison.
            lastEdit = report.Revision;
            if (!string.Equals(controlled.Value, value, StringComparison.Ordinal))
            {
                heldEdit = (turn ??= new RenderTurn(stateHasChanged)).ReachAsync();
                await heldEdit.ConfigureAwait(true);
                if (disposed || lastEdit != report.Revision)
                {
                    return;
                }
            }

            valueRevision = Math.Max(valueRevision, report.Revision);

            // FLD-API-15: an edit the consumer did not apply is reverted by the rollback, which the module writes unless keys
            // were typed since (their own reports are answered in turn).
            if (!string.Equals(controlled.Value, value, StringComparison.Ordinal))
            {
                rollback = true;
                revision++;
                SendOptions();
            }

            return;
        }

        // An uncontrolled native edit commits despite Cancel(): the browser already changed the text.
        await SynchronousPart(parameters.ValueChanged.InvokeAsync(value)).ConfigureAwait(true);
        controlled.SetValueIfUncontrolled(value);
        bool prevented = report.Event?.DefaultPrevented == true;
        if (fieldScope is null)
        {
            if (!canceled && !prevented)
            {
                form.ClearErrors(OwnName);
                participation.NotifyChanged();
            }

            return;
        }

        using FieldRootContext.BatchScope batch = fieldScope.Batch();
        fieldScope.SetDirty(!Equals(value, fieldScope.ValidityData.InitialValue ?? string.Empty));
        fieldScope.SetFilled(value.Length > 0);
        if (!canceled && !prevented)
        {
            fieldScope.ClearErrors();
            participation.NotifyChanged();
            fieldScope.Validation.Change(value);
        }
    }

    // FLD-FOC-02: touched, then focused released, then the onBlur commit; FLD-FRM-17 for a controlled value. ADR 05
    // Amendments 2026-12-03: a consumer-owned control commits the consumer's value as C# held it before the blur handler
    // (Base UI's input shows it), after the reaction it is still owed; the handler runs up to its synchronous part.
    private async Task HandleBlurAsync(FormControlReport report)
    {
        RunWaitingCommit();
        string? held = controlled.IsControlled ? Serialized : null;
        bool shown = held is null || string.Equals(report.Value, held, StringComparison.Ordinal);
        if (held is not null && shown)
        {
            FlushControlledReaction(held);
        }

        if (consumerHandlers.RunSynchronousPart(BlurEvent, new FocusEventArgs { Type = "blur" }, dispatchException) || fieldScope is null)
        {
            return;
        }

        // What the consumer's blur handler left: a value other than the committed one is its normalization (FLD-FRM-17).
        string? normalized = held is null ? null : Serialized;
        if (held is not null && !shown && fieldScope.ValidationMode == ValidationMode.OnBlur)
        {
            using (fieldScope.Batch())
            {
                fieldScope.SetTouched(true);
                fieldScope.SetFocused(this, false, EffectiveDisabled);
            }

            // The input does not show the consumer's value yet: the commit waits for that value's state (and its
            // normalization's), which the module reports for its refresh.
            WaitingCommit waiting = StartWaitingCommit(held, string.Equals(normalized, held, StringComparison.Ordinal) ? null : normalized, blur: true);
            await waiting.Answered.ConfigureAwait(true);
            if (disposed || fieldScope is null || !ReferenceEquals(waitingCommit, waiting))
            {
                return;
            }

            RunWaitingCommit();
            return;
        }

        using FieldRootContext.BatchScope batch = fieldScope.Batch();
        fieldScope.SetTouched(true);
        fieldScope.SetFocused(this, false, EffectiveDisabled);
        if (fieldScope.ValidationMode != ValidationMode.OnBlur)
        {
            return;
        }

        CommitBlur(held ?? report.Value ?? lastValue ?? string.Empty, normalized);
    }

    private void CommitBlur(string value, string? normalized)
    {
        fieldScope!.Observe(fieldScope.Validation.CommitAsync(value));
        blurPending = false;
        if (normalized is null || string.Equals(normalized, value, StringComparison.Ordinal))
        {
            return;
        }

        // The consumer's handler normalised the value. Base UI's microtask commits it before any later change, against the input
        // showing it: once its reaction ran (the input showed it), at once; else as a waiting commit, whose state rides on
        // the update of the render the normalization causes (AfterRenderAsync), and which a later change or commit waits for
        // (the gap found with the final review of ADR 05 Amendments 2026-12-03).
        if (string.Equals(reactedSerialized, normalized, StringComparison.Ordinal))
        {
            blurValue = normalized;
            blurPending = true;
            RunBlurRecommit(normalized);
            return;
        }

        WaitingCommit recommit = new(value, normalized, blur: true, Task.CompletedTask, syncPending && string.Equals(syncedSerialized, normalized, StringComparison.Ordinal) ? revision : 0)
        {
            Recommit = true,
        };
        recommit.Record(lastValue, validationInput.State);
        waitingCommit = recommit;
        if (handle is null)
        {
            recommit.Ready = true;
            RunWaitingCommit();
        }
    }

    // FLD-KEY-01/04, FFI-ALG-16: the consumer's handler first; Enter on an input marks touched, then commits now or after the
    // module's 0 ms task unless the form submitted meanwhile.
    private Task HandleKeyDownAsync(FormControlReport report, int submitCount)
    {
        EventSnapshot snapshot = report.Event ?? EventSnapshot.CreatePlaceholder();
        string? held = controlled.IsControlled ? Serialized : null;
        if (consumerHandlers.RunSynchronousPart(KeyDownEvent, snapshot.ToKeyboardEventArgs(), dispatchException))
        {
            return Task.CompletedTask;
        }

        if (!string.Equals(snapshot.Key, "Enter", StringComparison.Ordinal) || !string.Equals(snapshot.Target?.TagName, "INPUT", StringComparison.OrdinalIgnoreCase) || fieldScope is null)
        {
            return Task.CompletedTask;
        }

        RunWaitingCommit();
        enterPending = false;
        fieldScope.SetTouched(true);
        if (report.SameForm && !snapshot.DefaultPrevented)
        {
            enterPending = true;
            enterSubmitCount = submitCount;
            return Task.CompletedTask;
        }

        // ADR 05 Amendments 2026-12-03: the commit follows the reaction the consumer's value is still owed.
        CommitCurrent(held, held is null || string.Equals(report.Value, held, StringComparison.Ordinal), report);
        return Task.CompletedTask;
    }

    // FLD-KEY-04: Base UI commits the element's value after the 0 ms task, which for a consumer-owned control is the value
    // the consumer's handlers set meanwhile. C# holds that value before the element does on Server, where the module's
    // report can leave before the render that writes it, so a consumer-owned control commits its own value.
    private void HandleEnter(FormControlReport report)
    {
        if (!enterPending || fieldScope is null)
        {
            return;
        }

        enterPending = false;
        if (form.SubmitCount == enterSubmitCount)
        {
            // ADR 05 Amendments 2026-12-03: the commit follows the reaction the consumer's value is still owed.
            string? held = controlled.IsControlled ? Serialized : null;
            CommitCurrent(held, held is null || string.Equals(report.Value, held, StringComparison.Ordinal), report);
        }
    }

    // A report whose handling starts a commit: a blur, Enter on the input, or the deferred Enter commit.
    private static bool StartsCommit(FormControlReport report) => report.Type switch
    {
        "blur" or "enter" => true,
        "keydown" => report.Event is { } snapshot
            && string.Equals(snapshot.Key, "Enter", StringComparison.Ordinal)
            && string.Equals(snapshot.Target?.TagName, "INPUT", StringComparison.OrdinalIgnoreCase),
        _ => false,
    };

    private void HandleSync(FormControlReport report)
    {
        if (waitingCommit is { Ready: false } waiting)
        {
            // The answer to a waiting commit's refresh: the state of a value the element shows is the sync's own. A blur
            // handler's normalization waits on no task of its own: it runs here, before this sync's reaction.
            waiting.Record(report.Value, report.Validity);
            waiting.Ready = waiting.Revision != 0 && report.Revision >= waiting.Revision;
            if (waiting.Ready && waiting.Recommit)
            {
                RunWaitingCommit();
            }
        }

        if (syncPending && report.Revision >= revision)
        {
            syncPending = false;
            if (controlled.IsControlled)
            {
                RunControlledSequence(Serialized);
            }
            else if (fieldScope is not null && report.Value is not null)
            {
                fieldScope.SetFilled(report.Value.Length > 0);
            }
        }

        refreshes.Answer(report.Revision);
    }

    // ADR 05 Amendments 2026-10-22 item 3: inside a field, the context's messages for the control are the field's external errors.
    private void OnEditContextMessages(IReadOnlyList<string> messages) => fieldScope?.SetExternalErrors(participation, messages);

    private void OnFieldChanged()
    {
        if (!rendered || CurrentKey() == renderedKey)
        {
            return;
        }

        stateHasChanged();
    }

    // Unmounting (disposal, or Enabled set to false): unregister, release the claim and the focused flag. The final review of
    // ADR 05 Amendments 2026-12-03, item 1: a commit still waiting for its states ends with the element it waits on.
    private void Unmount()
    {
        turn?.Rendered();
        DropWaitingCommit();
        if (fieldScope is null)
        {
            return;
        }

        using FieldRootContext.BatchScope batch = fieldScope.Batch();
        if (registered)
        {
            registered = false;
            sentRegistration = null;
            fieldScope.RegisterControl(this, null);
        }

        if (claimRegistered)
        {
            claimRegistered = false;
            scope!.UnregisterControlId(this);
        }

        fieldScope.SetFocused(this, false, EffectiveDisabled);
        if (ReferenceEquals(fieldScope.Validation.InputRef, validationInput))
        {
            fieldScope.Validation.InputRef = null;
        }
    }

    // ADR 05 Amendments 2026-12-01: a consumer callback's synchronous part fails the report; its rest is observed.
    private Task SynchronousPart(Task callback)
    {
        if (callback.IsCompleted)
        {
            return callback;
        }

        Observe(callback);
        return Task.CompletedTask;
    }

    private void Observe(Task task)
    {
        if (task.IsCompletedSuccessfully)
        {
            return;
        }

        _ = ObserveAsync(task);
    }

    private async Task ObserveAsync(Task task)
    {
        try
        {
            await task.ConfigureAwait(true);
        }
        catch (Exception exception) when (!task.IsCanceled)
        {
            await dispatchException(exception).ConfigureAwait(true);
        }
    }

    // The reviews of ADR 05 Amendments 2026-12-03.
    /// <summary>A commit waiting for the states of the values it validates.</summary>
    /// <param name="value">The consumer's value the commit validates.</param>
    /// <param name="normalized">The value the consumer's blur handler left, when it differs; otherwise <see langword="null"/>.</param>
    /// <param name="blur">Whether a blur started the commit; otherwise Enter did.</param>
    /// <param name="answered">The refresh that asks the module for the states, or a completed task for a recommit.</param>
    /// <param name="revision">The revision whose sync answers it, or 0 while no update has asked yet.</param>
    private sealed class WaitingCommit(string value, string? normalized, bool blur, Task answered, int revision)
    {
        // Completed when the commit has run or been dropped: what waits on it (a later blur or Enter) resumes after the work
        // that ran it, not inside it.
        private readonly TaskCompletionSource done = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public string Value { get; } = value;

        public string? Normalized { get; } = normalized;

        public bool Blur { get; } = blur;

        public Task Answered { get; } = answered;

        public Task Done => done.Task;

        public int Revision { get; set; } = revision;

        // Only the blur handler's normalization: the blur already committed Value, which the input showed.
        public bool Recommit { get; init; }

        public bool Ready { get; set; }

        public NativeValidity? ValueState { get; private set; }

        public NativeValidity? NormalizedState { get; private set; }

        public void Finish() => done.TrySetResult();

        // A report of the element showing a value, or the module's `commit` report of one it does not show.
        public void Record(string? shown, NativeValidity? state)
        {
            if (state is null || shown is null)
            {
                return;
            }

            if (ValueState is null && string.Equals(shown, Value, StringComparison.Ordinal))
            {
                ValueState = state;
            }

            if (NormalizedState is null && string.Equals(shown, Normalized, StringComparison.Ordinal))
            {
                NormalizedState = state;
            }
        }
    }

    /// <summary>What a render of the control shows, compared to tell whether a change of the field needs another render.</summary>
    private readonly record struct RenderKey(FieldStateSnapshot State, string Id, string? Name, bool Disabled, string? LabelId, string? DescribedBy, bool AriaInvalid);
}

/// <summary>The parameters of a field control that its behavior reads.</summary>
/// <param name="Name">The control's name parameter.</param>
/// <param name="Disabled">The control's disabled parameter.</param>
/// <param name="AutoFocus">The control's autofocus parameter.</param>
/// <param name="DefaultValue">The default value.</param>
/// <param name="ValueChanged">The binding callback of the value.</param>
/// <param name="OnValueChange">The change callback.</param>
/// <param name="ValueExpression">The expression of the bound value.</param>
/// <param name="EditContext">The cascaded edit context.</param>
/// <param name="AdditionalAttributes">The unmatched attributes.</param>
/// <param name="Enabled">Whether the part renders.</param>
internal readonly record struct FieldControlParameters(
    string? Name,
    bool Disabled,
    bool AutoFocus,
    string? DefaultValue,
    EventCallback<string?> ValueChanged,
    EventCallback<ValueChangeEventArgs<string>> OnValueChange,
    Expression<Func<string?>>? ValueExpression,
    EditContext? EditContext,
    IReadOnlyDictionary<string, object>? AdditionalAttributes,
    bool Enabled);
