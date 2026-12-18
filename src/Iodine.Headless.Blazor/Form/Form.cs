using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// Base UI's Form (form/Form.tsx); the contract is docs/components/form.md and the form scope of
// docs/architecture/field-and-form-infrastructure.md §2. FRM-STR-01, FFI-STR-04: the form scope is cascaded fixed as
// IFormScope around the part's whole output (ADR 16 rule 9, IOD2001; the M2 contexts design point, settled by the
// orchestrator 2026-10-22), so portaled fields and a substituted root see it. FRM-STA-01: the state is empty.
// FRM-API-05: Base UI's actionsRef is ValidateAsync and ClearErrors, reached by @ref (ADR 08 Amendments 2026-10-22).
// FRM-EVT-01, FFI-ALG-05: the form module prevents every native submit and reports it with the state of every enrolled
// control; HandleSubmitAsync runs the six steps and answers (design points F1, F2 of M2 track 2, settled by the
// orchestrator 2026-10-23). On a runtime that is not in-process the steps take two phases, the request's validation and
// the commit's callbacks, so the module can ask again over a changed control before any callback ran (the review of the
// field and form audit, item 1). FRM-DOM-02, FRM-DOM-03 (design point F6, settled by the orchestrator 2026-10-23; ADR 04 §3's
// one-way contract): the form draws a token it never renders, which its attach registers the element under and its
// controls carry; a substituted form without an element reference attaches by a generated id it renders (ADR 02 decision 1).
// ADR 19: the form hosts external validators (IFormValidationHost through the same cascade); a submission and
// ValidateAsync run their whole-form pass, and the form renders data-validating while one is pending (decision 8).
/// <summary>
/// Represents a form that validates its fields and collects their values: Base UI's <c>Form</c>, rendered as a
/// <c>form</c>. Every <see cref="FieldRoot"/> inside it, including one rendered elsewhere in the page through a portal,
/// takes part in it.
/// </summary>
/// <remarks>
/// <para>
/// On every submission the form validates each field. When one is invalid, the submission is blocked and the first invalid
/// control receives focus; otherwise <see cref="OnSubmit"/> runs, then <see cref="OnFormSubmit"/> with the fields' values.
/// </para>
/// <para>
/// A validator component can join the form through <see cref="IFormValidationHost"/>, which the form cascades. A
/// submission waits for every such validator and is blocked by any error one reports; while it waits, the form renders
/// <c>data-validating</c>. Errors that no field shows are rendered by <see cref="FormErrorSummary"/>.
/// </para>
/// <para>
/// <see cref="Errors"/> shows errors the form receives from elsewhere, typically a server, on the fields with those names.
/// A field's error goes away as soon as its value changes.
/// </para>
/// </remarks>
public sealed partial class Form : PartBase<EmptyState>
{
    private const string DefaultTag = "form";

    // The marker of a form whose native submissions the initializer prevents until the form module attaches (audit F6).
    private const string GuardAttribute = "data-iodine-form";

    // The review of the field and form audit, item 2: the longest a submission waits for its controls' refreshes, which run
    // at once and take a round trip each; past it, the form validates the state C# holds.
    private static readonly TimeSpan s_refreshBound = TimeSpan.FromSeconds(5);

    private readonly RenderFragment renderPart;
    private readonly FormScope scope = new();
    private readonly Action scopeChanged;
    private readonly Func<FormSubmitRequest, bool, Task<FormSubmitAnswer>> submitHandler;
    private readonly Action validatorsChanged;
    private readonly TaskCompletionSource attachedSource = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private FormTwin? twin;
    private TwinHandle<FormOptions>? handle;
    private FormOptions? sentOptions;
    private string? substituteId;
    private string? lateId;
    private int seenErrorsVersion;
    private bool focusPending;
    private int focusRevision;
    private IReadOnlyList<string>? focusIds;
    private bool proceeded;
    private int proceededVersion;
    private int proceededErrorsVersion;
    private FormValues? proceededValues;
    private int submitSequence;
    private int awaitingSubmissions;
    private RenderTurn? turn;
    private bool renderedValidating;

    /// <summary>Initializes a new instance of the <see cref="Form"/> class.</summary>
    public Form()
    {
        renderPart = RenderPart;
        scopeChanged = OnScopeChanged;
        submitHandler = HandleSubmitAsync;
        validatorsChanged = OnValidatorsChanged;
    }

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    [Inject]
    private PartIdGenerator IdGenerator { get; set; } = null!;

    [Inject]
    private IServiceProvider Services { get; set; } = null!;

    private string? ConsumerId => AdditionalAttributes is not null && AdditionalAttributes.TryGetValue("id", out object? value) && value is string text ? text : null;

    // FRM-API-01, FFI-API-02.
    /// <summary>Gets or sets when the form's fields validate.</summary>
    /// <value>
    /// <see cref="ValidationMode.OnSubmit"/>, the default, to validate on submission and then on every change;
    /// <see cref="ValidationMode.OnBlur"/> to validate a field when it loses focus; <see cref="ValidationMode.OnChange"/> to
    /// validate on every change. A field's own <see cref="FieldRoot.ValidationMode"/> takes precedence.
    /// </value>
    [Parameter]
    public ValidationMode ValidationMode { get; set; } = ValidationMode.OnSubmit;

    // FRM-API-02, FRM-EDGE-03.
    /// <summary>Gets or sets the errors the form shows on its fields, by field name.</summary>
    /// <value>
    /// The errors, typically returned by a server after a submission; or <see langword="null"/>, the default, for none.
    /// Give a new instance to replace them: the form keeps the instance it has until the parameter is a different instance.
    /// </value>
    [Parameter]
    public FormErrors? Errors { get; set; }

    // FRM-API-04, FRM-EVT-02.
    /// <summary>Gets or sets the callback invoked when a submission passed validation, before <see cref="OnFormSubmit"/>.</summary>
    /// <value>The callback, which never runs for a blocked submission.</value>
    [Parameter]
    public EventCallback<FormSubmitEventArgs> OnSubmit { get; set; }

    // FRM-API-03, FRM-EVT-03/04.
    /// <summary>Gets or sets the callback invoked with the fields' values when a submission passed validation.</summary>
    /// <value>
    /// The callback. When it is set, the browser does not submit the form: the values are the callback's to send.
    /// </value>
    [Parameter]
    public EventCallback<FormSubmitEventArgs> OnFormSubmit { get; set; }

    // FRM-API-06, FRM-DOM-01.
    /// <summary>Gets or sets a value indicating whether the browser's own constraint validation is turned off.</summary>
    /// <value>
    /// <see langword="true"/>, the default, to render <c>novalidate</c> so that only the form's fields validate;
    /// <see langword="false"/> to let the browser also validate, and show its messages, before the form submits.
    /// </value>
    [Parameter]
    public bool NoValidate { get; set; } = true;

    /// <inheritdoc />
    protected override string DefaultTagName => DefaultTag;

    /// <inheritdoc />
    protected override EmptyState State => EmptyState.Instance;

    // For the fixtures: completes once the form module is attached, so a browser test can wait for its listener.
    /// <summary>Gets a task that completes when the form's browser-side behavior is attached to its element.</summary>
    /// <value>A task that completes after the first interactive render attached the behavior.</value>
    internal Task TwinAttached => attachedSource.Task;

    // FRM-STA-03, for the tests: the number of submissions started.
    /// <summary>Gets the number of submissions the form has started.</summary>
    /// <value>The submission counter.</value>
    internal int SubmitCount => scope.SubmitCount;

    /// <inheritdoc />
    private protected override bool Validating => scope.Validators.FormValidating;

    /// <inheritdoc />
    protected override void OnInitialized()
    {
        scope.FormToken = IdGenerator.Next();
        scope.AddListener(scopeChanged);
        scope.Validators.DispatchException = DispatchExceptionAsync;
        scope.Validators.AddListener(validatorsChanged);
        base.OnInitialized();
    }

    /// <inheritdoc />
    protected override void OnParametersSet()
    {
        scope.SetValidationMode(ValidationMode);
        scope.SetErrors(Errors);
    }

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        string? elementId = Element is null ? ConsumerId ?? substituteId ?? lateId : null;
        if (Element is null && elementId is null)
        {
            // A substitute whose root is a component leaves no element reference: render an id, attach next time.
            lateId = IdGenerator.Next();
            StateHasChanged();
            return;
        }

        if (focusPending)
        {
            // FRM-FOC-02, FFI-FOC-03, FFI-FRM-27: the registry already holds the fields' verdicts on the new errors.
            focusPending = false;
            focusRevision++;
            focusIds = InvalidControlIds(out _);
        }

        FormOptions options = new() { Submit = new FormSubmitOptions { Token = scope.FormToken, FocusRevision = focusRevision, Focus = focusIds } };
        if (handle is not null)
        {
            if (options != sentOptions)
            {
                sentOptions = options;
                await handle.UpdateAsync(options).ConfigureAwait(true);
            }

            return;
        }

        twin ??= new FormTwin(JSRuntime) { SubmitHandler = submitHandler };
        sentOptions = options;
        handle = Element is { } element ? await twin.AttachAsync(element, options).ConfigureAwait(true) : await twin.AttachAsync(elementId!, options).ConfigureAwait(true);
        attachedSource.TrySetResult();
    }

    /// <inheritdoc />
    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        turn?.Rendered();
        builder.OpenComponent<CascadingValue<IFormScope>>(0);
        builder.AddComponentParameter(1, nameof(CascadingValue<IFormScope>.Value), scope);
        builder.AddComponentParameter(2, nameof(CascadingValue<IFormScope>.IsFixed), true);
        builder.AddComponentParameter(3, nameof(CascadingValue<IFormScope>.ChildContent), renderPart);
        builder.CloseComponent();
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            turn?.Rendered();
            scope.RemoveListener(scopeChanged);
            scope.Validators.RemoveListener(validatorsChanged);
            scope.Validators.Dispose();
            if (twin is not null)
            {
                twin.SubmitHandler = null;
                _ = twin.DisposeAsync().AsTask();
                twin = null;
                handle = null;
            }
        }

        base.Dispose(disposing);
    }

    // FRM-API-05, FRM-FRM-11/12, FRM-EDGE-01/02, FFI-API-06, FFI-FRM-20.
    /// <summary>Validates the form's fields now, without submitting.</summary>
    /// <param name="fieldName">
    /// The name of the field to validate: the first registered field with that name is validated. <see langword="null"/>
    /// or empty, the default, validates every field.
    /// </param>
    /// <returns>A task that completes when the validations finished, the form's external validators included.</returns>
    /// <remarks>
    /// The fields show their verdicts as on submission. Nothing is submitted, focused or counted as a submission, and no
    /// callback runs. A name that no field has validates nothing. The form's external validators (<see cref="IFormValidator"/>)
    /// validate the whole form, or the named field.
    /// </remarks>
    public async Task ValidateAsync(string? fieldName = null)
    {
        // FRM-API-05, FFI-FRM-04 (audit F2): Base UI's validate() reads each control's validity from the DOM, so an untouched
        // control's native constraints count; the controls' state is read once, through the form element, as a submission
        // reads it. On Server the read is also the barrier of a submission's update (audit F4).
        await ReadControlsAsync().ConfigureAwait(true);
        if (JSRuntime is not IJSInProcessRuntime)
        {
            await RefreshPendingControlsAsync().ConfigureAwait(true);
        }

        FieldRegistry registry = scope.Registry;
        if (string.IsNullOrEmpty(fieldName))
        {
            // Form.tsx:91-99 (audit F13): every field's validation starts before any is awaited.
            string[] ids = [.. registry.Ids];
            List<Task>? running = null;
            foreach (string id in ids)
            {
                if (registry.TryGet(id, out FieldRegistryEntry entry))
                {
                    Task validation = entry.Validate();
                    if (!validation.IsCompletedSuccessfully)
                    {
                        (running ??= []).Add(validation);
                    }
                }
            }

            // ADR 19 decision 3: the whole form's Validate pass, after every field's own validation started.
            Task<FormPassOutcome> pass = scope.Validators.RunFormPassAsync(FormValidationTrigger.Validate);
            if (running is not null)
            {
                await Task.WhenAll(running).ConfigureAwait(true);
            }

            await pass.ConfigureAwait(true);
            return;
        }

        foreach (string id in registry.Ids)
        {
            if (registry.TryGet(id, out FieldRegistryEntry entry) && string.Equals(entry.Name, fieldName, StringComparison.Ordinal))
            {
                Task own = entry.Validate();
                Task fieldPass = entry.Control is FieldRootContext field ? field.StartValidatorPass(FormValidationTrigger.Validate) : Task.CompletedTask;
                await own.ConfigureAwait(true);
                await fieldPass.ConfigureAwait(true);
                return;
            }
        }
    }

    // FRM-EVT-06, FFI-EVT-03.
    /// <summary>Removes the form's error for a field.</summary>
    /// <param name="name">The field's name; <see langword="null"/>, empty or a name without an error removes nothing.</param>
    /// <remarks>The error stays removed until <see cref="Errors"/> is a new instance.</remarks>
    public void ClearErrors(string? name) => scope.ClearErrors(name);

    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes)
    {
        renderedValidating = scope.Validators.FormValidating;
        if (NoValidate)
        {
            attributes.Set("novalidate", true);
        }

        // FRM-EVT-01 (audit F6, and item 4 of its review): a form that will run interactively carries the marker the library's
        // JS initializer guards until the form module attaches. An interactive render carries it (RendererInfo, ADR 06's
        // signal: a standalone WebAssembly or Server host and Blazor Hybrid assign no render mode), and so does the prerender
        // of a component with an interactive render mode, which Blazor's renderers give its descendants too. A statically
        // rendered form does not, so the browser submits it as any form; so does the prerender of a legacy host's
        // ServerPrerendered component, which carries no render mode to tell it from a static render.
        if (RendererInfo.IsInteractive || AssignedRenderMode is not null)
        {
            attributes.Set(GuardAttribute, true);
        }

        // A substitute callback leaves no element reference: the form's handle is an id it renders, drawn in the first
        // render (the consumer's id wins), as a part's substitute does under ADR 02 decision 1.
        if (RenderFunction is not null)
        {
            substituteId ??= IdGenerator.Next();
            attributes.Set("id", substituteId);
        }
        else if (lateId is not null)
        {
            attributes.Set("id", lateId);
        }
    }

    // ADR 04 Amendments 2026-10-18 item 1: the form module owns the submit event, so no second Blazor handler runs for it.
    /// <inheritdoc />
    protected override bool ForwardsConsumerHandler(string eventName) => !string.Equals(eventName, "onsubmit", StringComparison.Ordinal);

    private void RenderPart(RenderTreeBuilder builder) => base.BuildRenderTree(builder);

    // FRM-EVT-01, FFI-ALG-05: (1) count; (2) validate every entry in registration order, from the state the module read in
    // the submit task (FFI-FRM-04), each commit's synchronous part updating its entry, a pending validator never awaited
    // (FFI-FRM-14); (3) blocked: the invalid entries' controls for the module to focus (FRM-FOC-01), no callback; else (4)
    // the latch, (5) OnSubmit, (6) OnFormSubmit with the values; the native submission is re-issued only when neither
    // OnFormSubmit nor the consumer's veto prevents it (FRM-EVT-02/03).
    // The review of the field and form audit, item 1: on WebAssembly the request runs inside the dispatch that read the
    // controls, so nothing can change between the read and step (3), and steps (4)-(6) follow at once. On a runtime that is
    // not in-process the user can type while the request travels, so a request that passed answers `proceed` after step
    // (3), with no callback run; the module sends the commit, which runs steps (4)-(6) once, only when no control changed
    // since its read, and asks again otherwise.
    // The security review of the two phases: on Server the browser can invoke the commit itself, and the server's validation
    // is the trust boundary. A commit runs steps (4)-(6) only as the single use of the last request that answered
    // `proceed`, while no field's change started or settled, no field registered or left and the form's errors did not
    // change since its validation (the re-review, gaps A and B); any submission call consumes that request, and any other
    // commit runs the request's steps (with no controls read) instead. The callbacks receive the values that request
    // validated, so a C# value assigned since, whose change has not started yet, never reaches them.
    // ADR 19 decision 5: after the fields' own validation, the request cancels every pending validator pass, starts the
    // Submit pass and awaits it; then it blocks when a field is invalid, a form-level or unmatched error remains, or a
    // validator threw (fail closed). A later request supersedes one that still waits: the earlier pass is cancelled and the
    // earlier request answers `handled` (the module, which numbers its requests, ignores it anyway); a commit that
    // arrives meanwhile is stale and answers `handled` without touching the waiting request. The `proceed` stamp is taken
    // after the pass, and the pass's messages change neither Version nor ErrorsVersion. A pass that did not complete
    // synchronously takes the two phases on WebAssembly too, since the user could change a control while it ran.
    private async Task<FormSubmitAnswer> HandleSubmitAsync(FormSubmitRequest request, bool commit)
    {
        FieldRegistry registry = scope.Registry;
        if (commit && awaitingSubmissions > 0)
        {
            return new FormSubmitAnswer { Verdict = FormSubmitAnswer.HandledVerdict };
        }

        commit = commit && proceeded && proceededVersion == registry.Version && proceededErrorsVersion == scope.ErrorsVersion;
        FormValues? validated = commit ? proceededValues : null;
        proceeded = false;
        proceededValues = null;
        if (!commit)
        {
            ApplyStates(request.Controls);
            bool inProcess = JSRuntime is IJSInProcessRuntime;
            if (!inProcess && !await ReachTurnAsync().ConfigureAwait(true))
            {
                return new FormSubmitAnswer { Verdict = FormSubmitAnswer.HandledVerdict };
            }

            int sequence = ++submitSequence;
            scope.BeginSubmit();
            if (!inProcess && AnyControlMayBeBehind())
            {
                // FFI-FRM-04, FFI-EVT-01 (audit F4): Base UI validates against a DOM that already shows every committed value. On
                // Server the read above can precede a render batch, or an update, that writes a value C# already holds.
                await ReadControlsAsync().ConfigureAwait(true);
                await RefreshPendingControlsAsync().ConfigureAwait(true);
            }

            string[] ids = [.. registry.Ids];
            foreach (string id in ids)
            {
                if (registry.TryGet(id, out FieldRegistryEntry entry))
                {
                    Observe(entry.Validate());
                }
            }

            bool faulted = false;
            bool waited = false;
            if (scope.Validators.HasValidators)
            {
                Task<FormPassOutcome> pass = scope.Validators.RunFormPassAsync(FormValidationTrigger.Submit);
                FormPassOutcome outcome;
                if (pass.IsCompleted)
                {
                    outcome = pass.Result;
                }
                else
                {
                    waited = true;
                    awaitingSubmissions++;
                    try
                    {
                        outcome = await pass.ConfigureAwait(true);
                    }
                    finally
                    {
                        awaitingSubmissions--;
                    }
                }

                if (outcome == FormPassOutcome.Cancelled || sequence != submitSequence)
                {
                    return new FormSubmitAnswer { Verdict = FormSubmitAnswer.HandledVerdict };
                }

                faulted = outcome == FormPassOutcome.Faulted;
            }

            IReadOnlyList<string> focus = InvalidControlIds(out bool blocked);
            if (blocked || faulted || scope.Validators.SummaryErrors.Count > 0)
            {
                // ADR 19 decision 6: when only the summary's errors block, the summary takes focus, if it is rendered.
                if (!blocked && focus.Count == 0 && scope.Validators.SummaryErrors.Count > 0 && scope.Validators.SummaryId is { } summaryId)
                {
                    focus = [summaryId];
                }

                return new FormSubmitAnswer { Verdict = FormSubmitAnswer.BlockedVerdict, Focus = focus };
            }

            if (!inProcess || waited)
            {
                proceeded = true;
                proceededVersion = registry.Version;
                proceededErrorsVersion = scope.ErrorsVersion;
                proceededValues = registry.BuildValues();
                return new FormSubmitAnswer { Verdict = FormSubmitAnswer.ProceedVerdict };
            }
        }

        scope.SetSubmitted();
        GenericEventDetails details = new(EventReason.None, request.Event);
        FormSubmitEventArgs submitArgs = new(validated ?? registry.BuildValues(), details);
        try
        {
            await OnSubmit.InvokeAsync(submitArgs).ConfigureAwait(true);
            if (OnFormSubmit.HasDelegate)
            {
                await OnFormSubmit.InvokeAsync(new FormSubmitEventArgs(validated ?? registry.BuildValues(), details)).ConfigureAwait(true);
                return new FormSubmitAnswer { Verdict = FormSubmitAnswer.HandledVerdict };
            }
        }
        catch (Exception exception)
        {
            // FRM-EVT-02/03 (audit F8): Base UI's handler throws inside the submit event, an uncaught error. The consumer's
            // callback runs inside the module's invocation here, whose rejection reaches no boundary, so the exception goes
            // to the form's error boundary as a validator's does (ADR 16 rule 8), and nothing is submitted.
            await DispatchExceptionAsync(exception).ConfigureAwait(true);
            return new FormSubmitAnswer { Verdict = FormSubmitAnswer.HandledVerdict };
        }

        return new FormSubmitAnswer { Verdict = submitArgs.NativeSubmitPrevented ? FormSubmitAnswer.HandledVerdict : FormSubmitAnswer.SubmitVerdict };
    }

    // FFI-FRM-04, the scenario suite's review (2026-12-16): an edit made before the submission is judged by the value it left,
    // and a busy circuit runs the consumer's render that brings that value later (RenderTurn). A quiet circuit renders at
    // once. When the render does not run within the bound, C# still holds the values from before the edits, so nothing is
    // submitted, and the submission does not count: an edit before it is not one after a submission (FFI-FRM-01). A commit that
    // arrives meanwhile belongs to a submission this one replaced.
    private async Task<bool> ReachTurnAsync()
    {
        Task reached = (turn ??= new RenderTurn(StateHasChanged)).ReachAsync();
        if (reached.IsCompleted)
        {
            return true;
        }

        awaitingSubmissions++;
        try
        {
            await reached.WaitAsync(s_refreshBound, Services.GetService<TimeProvider>() ?? TimeProvider.System).ConfigureAwait(true);
            return true;
        }
        catch (TimeoutException)
        {
            return false;
        }
        finally
        {
            awaitingSubmissions--;
        }
    }

    // FFI-FRM-04, FFI-EDGE-07 (design point F2 of M2 track 2): the state the module read from each control, applied to the
    // entry or the validation input its id keys before the form validates.
    private void ApplyStates(IReadOnlyList<FormControlState> controls)
    {
        FieldRegistry registry = scope.Registry;
        foreach (FormControlState state in controls)
        {
            if (registry.TryGet(state.Id, out FieldRegistryEntry entry) && entry.Control is { } control && control.ApplyState(state.Value, state.Validity))
            {
                continue;
            }

            if (registry.TryGetInput(state.Id, out FieldValidationInput input))
            {
                input.Report(state.Validity);
            }
        }
    }

    // FRM-API-05 (audit F2): the form element handle's read, the submission's read for a validation no submission started.
    private async Task ReadControlsAsync()
    {
        if (handle is not { } attached)
        {
            return;
        }

        FormControlStates? states = await attached.ReadAsync("read", IodineJsonContext.Default.FormControlStates).ConfigureAwait(true);
        if (states is not null)
        {
            ApplyStates(states.Controls);
        }
    }

    // Audit F4: whether a submission's read can be behind a value C# holds (Server only), unless every control tells it is not.
    private bool AnyControlMayBeBehind()
    {
        FieldRegistry registry = scope.Registry;
        foreach (string id in registry.Ids)
        {
            if (registry.TryGet(id, out FieldRegistryEntry entry) && entry.Control is { MayBeBehind: true })
            {
                return true;
            }
        }

        return false;
    }

    // Audit F4 (FFI-FRM-04, FFI-EVT-01), Server: the read before this answered after the browser applied, and acknowledged,
    // every render batch sent before it, and the circuit runs each acknowledgement's after-render work in the order its
    // messages arrive, before the read's answer resumes this (a control has re-registered and asked for the refresh of a
    // value it writes there). Each control whose change still waits for its element's state refreshes, all at once, so the
    // form validates the state C# holds. One round trip for the read, one more only for such a control.
    private async Task RefreshPendingControlsAsync()
    {
        FieldRegistry registry = scope.Registry;
        List<Task>? refreshes = null;
        foreach (string id in registry.Ids)
        {
            if (registry.TryGet(id, out FieldRegistryEntry entry) && entry.Control is { NeedsRefresh: true } control)
            {
                (refreshes ??= []).Add(control.RefreshAsync());
            }
        }

        if (refreshes is not null)
        {
            try
            {
                await Task.WhenAll(refreshes).WaitAsync(s_refreshBound, Services.GetService<TimeProvider>() ?? TimeProvider.System).ConfigureAwait(true);
            }
            catch (TimeoutException)
            {
                // The review of the field and form audit, item 2: a refresh no report ends (an element gone while its part
                // lives on, an update lost) does not stall the submission; the form validates the state C# holds. A control
                // that unmounts or releases its element ends its own refresh at once.
            }
        }
    }

    // FFI-FOC-01/02: every invalid entry blocks; those with a control are listed, in registration order. A group's control
    // is its representative member when the form blocks (M2 track 6, settled by the orchestrator 2026-10-23).
    private List<string> InvalidControlIds(out bool anyInvalid)
    {
        anyInvalid = false;
        List<string> ids = [];
        FieldRegistry registry = scope.Registry;
        foreach (string id in registry.Ids)
        {
            if (!registry.TryGet(id, out FieldRegistryEntry entry) || entry.ValidityData.State.Valid != false)
            {
                continue;
            }

            anyInvalid = true;
            if ((entry.Control is { } control ? control.ResolveControlId(entry.ControlId) : entry.ControlId) is { } controlId)
            {
                ids.Add(controlId);
            }
        }

        return ids;
    }

    // ADR 19 decision 8: data-validating follows the whole-form pass.
    private void OnValidatorsChanged()
    {
        if (renderedValidating != scope.Validators.FormValidating)
        {
            StateHasChanged();
        }
    }

    // ADR 16 rule 8: a validator's exception reaches the form's error boundary.
    private void Observe(Task task)
    {
        if (!task.IsCompletedSuccessfully)
        {
            _ = ObserveAsync(task);
        }
    }

    private async Task ObserveAsync(Task task)
    {
        try
        {
            await task.ConfigureAwait(true);
        }
        catch (Exception exception)
        {
            await DispatchExceptionAsync(exception).ConfigureAwait(true);
        }
    }

    // FRM-FOC-02, FFI-FOC-03: any change of the error map consumes the submitted latch, whether a new Errors instance or a
    // field's clearErrors; the focus request goes to the module after the render.
    private void OnScopeChanged()
    {
        if (scope.ErrorsVersion == seenErrorsVersion)
        {
            return;
        }

        seenErrorsVersion = scope.ErrorsVersion;
        if (scope.ConsumeSubmitted())
        {
            focusPending = true;
            StateHasChanged();
        }
    }
}
