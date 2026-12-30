using System.Globalization;
using System.Linq.Expressions;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Store;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Forms;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// Base UI's NumberField.Root (number-field/root/NumberFieldRoot.tsx); the contract is docs/components/number-field.md.
// - The element is a div with the state attributes only (NUM §5.1); after it the part renders the visually hidden
//   `<input type="number">` that submits the raw value (BuildAfterElement, ADR 02 Amendments 2026-10-22; NUM-STR-01,
//   NUM-DOM-06/07).
// - The value is a Controlled<double?> fixed at the first parameter set (NUM-STA-03, NUM-EDGE-04). Every request passes
//   through the step pipeline (Utilities/NumberStepValidation, NUM-STA-07..12) in SetValueAsync, Base UI's setValue, with
//   the firing rule of NUM-STA-18 and the cancel semantics of NUM-EVT-04: a canceled change is not stored, whatever its
//   reason (ADR 05 Amendments 2026-12-01, which takes NumberField out of the native-text-edit exception).
// - NUM §14's instance fields are this part's: the sync flag (AllowInputSync), the last changed value and the pending
//   commit; the display text follows the value while the flag is set (NUM-STA-06, re-derived in UpdateState).
// - The text is formatted by Utilities/NumberFormatter (NUM-I18N-01); the formatter is resolved once per (culture, format)
//   pair and the text once per (value, formatter), so an unchanged render formats nothing (NUM-I18N-13).
// - Inside a field the number field is the field's control (NUM §8): NumberFieldField claims the visible input's id,
//   registers the value while a NumberFieldInput is mounted, makes the hidden input the validation input through the
//   `form` module (whose `value` it owns after attach, C# → JS) and reacts to each new value; ADR 05 Amendments
//   2026-10-22 and 2026-11-18 item 2: the cascaded EditContext through ValueExpression.
/// <summary>
/// Represents a numeric text field with optional stepper buttons: Base UI's <c>NumberField.Root</c>, rendered as a
/// <c>div</c> followed by a visually hidden <c>input type="number"</c> that takes part in forms and native validation.
/// </summary>
/// <remarks>
/// <para>
/// The value is the consumer's when <see cref="Value"/> is supplied at the first render (<c>@bind-Value</c> works, and
/// <see langword="null"/> is a valid empty value), and the field's own otherwise, starting from <see cref="DefaultValue"/>.
/// Every change is validated: snapped to the step grid when <see cref="SnapOnStep"/> is set, clamped to
/// <see cref="Min"/> and <see cref="Max"/>, and rounded to the precision <see cref="Format"/> shows.
/// </para>
/// <para>
/// The text the input shows is the value formatted under <see cref="Culture"/> and <see cref="Format"/>; while the user
/// types, the typed text stays until the input loses focus or a step changes the value.
/// </para>
/// </remarks>
public sealed partial class NumberFieldRoot : PartBase<NumberFieldRootState>
{
    private const string DefaultTag = "div";
    private const string NumericInputMode = "numeric";
    private const string DecimalInputMode = "decimal";
    private const string TextInputMode = "text";

    private static readonly StateAttributesMapping<NumberFieldRootState> s_mapping = FieldValidityMapping.Create<NumberFieldRootState>();

    private readonly NumberFieldRootContext context;
    private readonly Action fieldChanged;
    private readonly Action<ElementReference> captureHiddenInput;
    private Controlled<double?>? value;
    private NumberFieldField? fieldHalf;
    private ElementReference? hiddenInput;
    private string? renderedHiddenValue;
    private bool hiddenValueHandedOver;
    private int valueVersion;
    private double? versionedValue;
    private object? boxedValue;
    private int mountedInputs;
    private int echoedRevision;
    private int receivedRevision;
    private string? inputId;
    private string inputValue = string.Empty;
    private string? shownText;
    private int textVersion;
    private NumberFieldCaret textCaret;
    private int personVersion;
    private int runningSteps;
    private NumberFormatter? formatter;
    private NumberFormatter? allowedFor;
    private bool allowedMinus;
    private string? allowedCharacters;
    private double? formattedValue;
    private NumberFormatter? formattedWith;
    private string formattedText = string.Empty;
    private bool scrubbing;
    private Task reports = Task.CompletedTask;
    private int refreshedRevision;
    private string serializedValue = string.Empty;
    private RenderTurn? turn;
    private Task? awaitedRender;
    private double? requested;
    private int receivedReports;
    private int passedReports;
    private bool restoresHidden;
    private bool disposed;
    private NumberFieldRootState? state;
    private RenderFragment? cascade;
    private RenderFragment? cascadedContent;

    /// <summary>Initializes a new instance of the <see cref="NumberFieldRoot"/> class.</summary>
    public NumberFieldRoot()
    {
        context = new NumberFieldRootContext(this);
        fieldChanged = () => Refresh();
        captureHiddenInput = element => hiddenInput = element;
    }

    [Inject]
    private ILogger<NumberFieldRoot> Logger { get; set; } = null!;

    [Inject]
    private PartIdGenerator IdGenerator { get; set; } = null!;

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    [Inject]
    private DefaultFormScope Formless { get; set; } = null!;

    [Inject]
    private PlatformFlags Platform { get; set; } = null!;

    // The audit's NUM F3 (2026-12-01, the integration of the audit branches; shared-utilities.md §10 item 14): the
    // browser's culture, which the root formats and parses under while Culture is not set.
    [Inject]
    private BrowserCulture BrowserCulture { get; set; } = null!;

    [CascadingParameter]
    private FieldRootContext? FieldContext { get; set; }

    [CascadingParameter]
    private IFormScope? FormScope { get; set; }

    [CascadingParameter]
    private EditContext? CascadedEditContext { get; set; }

    // NUM-API-01; ADR 05 §2 and Amendments 2026-11-18 item 2 (decision 13).
    /// <summary>Gets or sets the value, when the consumer owns it.</summary>
    /// <value>
    /// The number, or <see langword="null"/> for an empty field. Supplying it at the first render, <see langword="null"/>
    /// included, makes the value the consumer's for the lifetime of the field: a change then only raises
    /// <see cref="OnValueChange"/> and <see cref="ValueChanged"/>.
    /// </value>
    [Parameter]
    public double? Value { get; set; }

    // ADR 05 §2: the binding half of @bind-Value.
    /// <summary>Gets or sets the callback that receives the new value after a change that was not canceled.</summary>
    /// <value>The callback <c>@bind-Value</c> supplies, invoked after <see cref="OnValueChange"/>.</value>
    [Parameter]
    public EventCallback<double?> ValueChanged { get; set; }

    // NUM-API-02
    /// <summary>Gets or sets the initial value, when the field owns its value.</summary>
    /// <value>The number, or <see langword="null"/>, the default, for an empty field. Read at the first render only.</value>
    [Parameter]
    public double? DefaultValue { get; set; }

    // NUM-API-03, NUM-EVT-01..13
    /// <summary>Gets or sets the callback invoked when the value is about to change.</summary>
    /// <value>
    /// The callback, which receives the validated next value and the change details. The details are a
    /// <see cref="NumberFieldChangeEventDetails"/>, so <c>((NumberFieldChangeEventDetails)args.Details).Direction</c> reads
    /// the direction of a step. Calling <see cref="ChangeEventDetails.Cancel"/> keeps the current value for every reason;
    /// for typing, clearing and pasting the input keeps the text as typed, and the value is read from it again on blur.
    /// </value>
    [Parameter]
    public EventCallback<ValueChangeEventArgs<double?>> OnValueChange { get; set; }

    // NUM-API-04, NUM-EVT-05; ADR 08 Amendments 2026-11-18 (decision 13 (a), the Details type confirmed by track 1).
    /// <summary>Gets or sets the callback invoked when an interaction that changed the value ends.</summary>
    /// <value>
    /// The callback, which receives the committed value and the commit details: the reason and the event that ended the
    /// interaction. It runs on blur after typing or a change, on each key, button and wheel step that changed the value, and
    /// on every release of a held stepper or a scrub, even when the value did not change.
    /// </value>
    [Parameter]
    public EventCallback<ValueCommittedEventArgs<double?>> OnValueCommitted { get; set; }

    // NUM-API-05
    /// <summary>Gets or sets the minimum value.</summary>
    /// <value>The minimum, or <see langword="null"/>, the default, for none (the smallest safe integer, -(2^53 - 1)).</value>
    [Parameter]
    public double? Min { get; set; }

    // NUM-API-05
    /// <summary>Gets or sets the maximum value.</summary>
    /// <value>The maximum, or <see langword="null"/>, the default, for none (the largest safe integer, 2^53 - 1).</value>
    [Parameter]
    public double? Max { get; set; }

    // NUM-API-06
    /// <summary>Gets or sets the amount a key, a stepper button, the wheel or a scrub changes the value by.</summary>
    /// <value>
    /// The step, or <see langword="null"/> for 1. <see cref="StepValue.Any"/> steps by 1 and lets the browser accept any
    /// value; a number is also the hidden input's <c>step</c>, which the browser validates the value against.
    /// </value>
    [Parameter]
    public StepValue? Step { get; set; }

    // NUM-API-07
    /// <summary>Gets or sets the step used while the Alt key is held.</summary>
    /// <value>The small step; the default is 0.1.</value>
    [Parameter]
    public double SmallStep { get; set; } = 0.1;

    // NUM-API-07
    /// <summary>Gets or sets the step used while the Shift key is held.</summary>
    /// <value>The large step; the default is 10.</value>
    [Parameter]
    public double LargeStep { get; set; } = 10;

    // NUM-API-08
    /// <summary>Gets or sets a value indicating whether a step snaps the value to the step grid.</summary>
    /// <value>
    /// <see langword="true"/> to snap step results to multiples of the step from <see cref="Min"/> (or 0); typed text is
    /// never snapped. The default is <see langword="false"/>.
    /// </value>
    [Parameter]
    public bool SnapOnStep { get; set; }

    // NUM-API-09
    /// <summary>Gets or sets a value indicating whether typed text may leave the range of <see cref="Min"/> and <see cref="Max"/>.</summary>
    /// <value>
    /// <see langword="true"/> to keep typed, pasted and cleared values unclamped, so the browser's range validation can
    /// report them, while steps still clamp; the default is <see langword="false"/>.
    /// </value>
    [Parameter]
    public bool AllowOutOfRange { get; set; }

    // NUM-API-10
    /// <summary>Gets or sets a value indicating whether the mouse wheel over the focused input steps the value.</summary>
    /// <value><see langword="true"/> to step with the wheel; the default is <see langword="false"/>.</value>
    [Parameter]
    public bool AllowWheelScrub { get; set; }

    // NUM-API-11; ADR 08 Amendments 2026-11-18 (decision 10 (a)).
    /// <summary>Gets or sets the options that format the value the input shows.</summary>
    /// <value>
    /// The options, or <see langword="null"/>, the default, for grouping and at most three fraction digits. The options also
    /// decide how typed text is parsed and the precision steps and typed values are rounded to.
    /// </value>
    [Parameter]
    public NumberFormatOptions? Format { get; set; }

    // NUM-API-12, NUM-I18N-03
    /// <summary>Gets or sets the culture the value is formatted and parsed under.</summary>
    /// <value>
    /// The culture, or <see langword="null"/>, the default, for the browser's default locale, which is read once per circuit
    /// or application after the first interactive render (<see cref="CultureInfo.CurrentCulture"/> until then, and in a
    /// prerender); with <see langword="null"/>, typed Arabic-Indic or Persian digits are also read as Arabic and Han numerals
    /// as Chinese. An app on Server that chooses its language itself sets it, for example to
    /// <see cref="CultureInfo.CurrentUICulture"/>.
    /// </value>
    [Parameter]
    public CultureInfo? Culture { get; set; }

    // NUM-API-13
    /// <summary>Gets or sets a value indicating whether the field ignores user interaction.</summary>
    /// <value>
    /// <see langword="true"/> to disable the input, the stepper buttons and the scrub areas and to keep the value out of
    /// form submission; otherwise, <see langword="false"/>. The default is <see langword="false"/>.
    /// </value>
    [Parameter]
    public bool Disabled { get; set; }

    // NUM-API-14
    /// <summary>Gets or sets a value indicating whether the user cannot change the value.</summary>
    /// <value>
    /// <see langword="true"/> to keep the value while the input stays focusable and the value submits with its form; the
    /// default is <see langword="false"/>.
    /// </value>
    [Parameter]
    public bool ReadOnly { get; set; }

    // NUM-API-15
    /// <summary>Gets or sets a value indicating whether the field must have a value for its form to submit.</summary>
    /// <value><see langword="true"/> to require a value; the default is <see langword="false"/>.</value>
    [Parameter]
    public bool Required { get; set; }

    // NUM-API-16
    /// <summary>Gets or sets the name the value is submitted under.</summary>
    /// <value>The name placed on the hidden input, or <see langword="null"/> for none. An enclosing field's name wins.</value>
    [Parameter]
    public string? Name { get; set; }

    // NUM-API-17; ADR 08 Amendments 2026-10-22 (the parameter keeps the name `Form`).
    /// <summary>Gets or sets the id of the form that owns the field when it is rendered outside that form.</summary>
    /// <value>The form's id, placed as the hidden input's <c>form</c> attribute; or <see langword="null"/>.</value>
    [Parameter]
    public string? Form { get; set; }

    // NUM-API-18
    /// <summary>Gets or sets the id of the visible input.</summary>
    /// <value>The id rendered on <see cref="NumberFieldInput"/>, or <see langword="null"/> for a generated one.</value>
    [Parameter]
    public new string? Id { get; set; }

    // ADR 05 Amendments 2026-10-22 and 2026-11-18 item 2 (decision 14 (a)): EditContext participation.
    /// <summary>Gets or sets the expression of the bound value, which <c>@bind-Value</c> supplies.</summary>
    /// <value>
    /// The expression that identifies the bound value; <see langword="null"/> by default. Inside an <c>EditForm</c> or any
    /// other ancestor that cascades an <see cref="EditContext"/>, the field notifies the context of every committed change,
    /// takes the identifier's field name as its name when <see cref="Name"/> is <see langword="null"/>, and inside a
    /// <see cref="FieldRoot"/> shows the context's messages for the identifier as the field's errors. Without an edit
    /// context it has no effect.
    /// </value>
    [Parameter]
    public Expression<Func<double?>>? ValueExpression { get; set; }

    /// <inheritdoc />
    protected override string DefaultTagName => DefaultTag;

    /// <inheritdoc />
    protected override NumberFieldRootState State => state!;

    /// <inheritdoc />
    protected override StateAttributesMapping<NumberFieldRootState>? StateAttributesMapping => s_mapping;

    // ADR 19 decision 8.
    /// <inheritdoc />
    private protected override bool Validating => context.Validating;

    // NUM-API-18: the labelable control id, the consumer's or the one drawn at first render.
    /// <summary>Gets the id of the visible input.</summary>
    internal string InputId => Id ?? inputId!;

    /// <summary>Gets the minimum used for clamping and the boundaries: <see cref="Min"/>, else the smallest safe integer.</summary>
    internal double MinWithDefault => Min ?? NumberStepValidation.MinSafeInteger;

    /// <summary>Gets the maximum used for clamping and the boundaries: <see cref="Max"/>, else the largest safe integer.</summary>
    internal double MaxWithDefault => Max ?? NumberStepValidation.MaxSafeInteger;

    /// <summary>Gets the snapping base when no minimum is set: <see cref="Min"/>, else 0.</summary>
    internal double MinWithZeroDefault => Min ?? 0;

    // NUM-API-13: the field's disabled state OR'd with the part's.
    /// <summary>Gets the field's effective disabled state.</summary>
    internal bool EffectiveDisabled => fieldHalf!.Disabled;

    // NUM-API-16: the field's name, else the part's own, else the EditContext identifier's field name.
    /// <summary>Gets the effective form name.</summary>
    internal string? EffectiveName => fieldHalf!.Name;

    /// <summary>Gets the field half.</summary>
    internal NumberFieldField Field => fieldHalf!;

    // NUM-STA-19: `numeric`, and on iOS `decimal` when no value can be negative, else `text` (the iOS numeric keyboard has no
    // minus key). The iOS flag arrives after the first interactive render (PlatformFlags; ADR 01's row like MNU-A11Y-01's).
    /// <summary>Gets the visible input's <c>inputmode</c>.</summary>
    internal string InputMode => Platform.Ios == true ? (MinWithDefault >= 0 ? DecimalInputMode : TextInputMode) : NumericInputMode;

    /// <summary>Gets the formatter of the current culture and format.</summary>
    internal NumberFormatter Formatter => formatter ??= NumberFormatter.Get(EffectiveCulture, Format);

    // NUM-API-12 (the audit's NUM F3, 2026-12-01): Base UI's `locale` left undefined is the browser's default locale.
    /// <summary>Gets the culture the root formats under: <see cref="Culture"/>, else the browser's once read, else <see langword="null"/> for the current culture.</summary>
    internal CultureInfo? EffectiveCulture => Culture ?? BrowserCulture.Reported;

    // NUM §14 "sync allowed": typing and pasting clear it; blur and every step set it again.
    /// <summary>Gets or sets a value indicating whether the display text follows the value.</summary>
    internal bool AllowInputSync { get; set; } = true;

    // NUM §14 "last changed value": the validated value of the last request, reported or not.
    /// <summary>Gets or sets the validated value of the last request.</summary>
    internal double? LastChangedValue { get; set; }

    // NUM §14 "pending programmatic change": a change reported since the last commit.
    /// <summary>Gets or sets a value indicating whether a change was applied since the last commit.</summary>
    internal bool HasPendingCommit { get; set; }

    // Base UI's valueRef: the value of the last render, which a stepper moves ahead within one interaction.
    /// <summary>Gets or sets the value a step starts from.</summary>
    internal double? ValueRef { get; set; }

    // The value the consumer took counts from then on, as in Base UI, though its render, which brings it, is held back.
    /// <summary>Gets the value of the last parameter set or committed request.</summary>
    internal double? CurrentValue => AwaitsRender ? requested : value!.Value;

    /// <summary>Gets the text the visible input shows.</summary>
    internal string InputValue => inputValue;

    /// <summary>Gets how often the text changed otherwise than by an edit of the text the input showed.</summary>
    internal int TextVersion => textVersion;

    /// <summary>Gets the caret or selection the input takes with the text of <see cref="TextVersion"/>.</summary>
    internal NumberFieldCaret TextCaret => textCaret;

    // Design point 7 (a): the revision of the last input report applied, echoed to the module with the text.
    /// <summary>Gets the revision of the last input report the root applied.</summary>
    internal int EchoedRevision => echoedRevision;

    // The second round of the typing review (2026-12-16): the after-render of an earlier batch comes when the page acknowledges
    // it, which can be in between. An answer sent from there said the hidden input was current, and a held submit went with the
    // number before.
    /// <summary>Gets a value indicating whether a requested value still waits for the render that brings it.</summary>
    internal bool AwaitsRender => awaitedRender is not null;

    /// <summary>Gets how many reports the module sent again, each of which the input answers with all it ever sent.</summary>
    internal int RepeatedReports { get; private set; }

    /// <summary>Gets the hidden input, once rendered.</summary>
    internal ElementReference? HiddenInput => hiddenInput;

    // Audit finding F7: the input part sends it with its options, so a submit held for C#'s answer finds it current.
    /// <summary>Gets the hidden input's value: the stored value serialized, or <see cref="string.Empty"/> when empty.</summary>
    internal string SerializedValue => serializedValue;

    // The scrub role focuses the visible input on a mouse press (NUM-FOC-04): the input part publishes its element here.
    /// <summary>Gets or sets the visible input's element, once a <see cref="NumberFieldInput"/> rendered one.</summary>
    internal ElementReference? InputElement { get; set; }

    /// <inheritdoc />
    public override Task SetParametersAsync(ParameterView parameters)
    {
        // NUM-STA-03, NUM-EDGE-04: ownership is fixed at the first parameter set (ADR 05 Amendments 2026-10-18).
        value ??= new Controlled<double?>("NumberField", "value", Logger);
        value.SetParameters(parameters, nameof(Value), nameof(DefaultValue));
        awaitedRender = null;
        return base.SetParametersAsync(parameters);
    }

    /// <inheritdoc />
    protected override void OnInitialized()
    {
        base.OnInitialized();

        // NUM-API-18: the input's id is drawn in render order (ADR 02 decision 5), whether or not an Input part renders.
        inputId = IdGenerator.Next();
        fieldHalf = new NumberFieldField(Formless, JSRuntime, fieldChanged, InvokeAsync, DispatchExceptionAsync);
        fieldHalf.Initialize(FieldContext);
    }

    /// <inheritdoc />
    protected override void OnParametersSet()
    {
        formatter = NumberFormatter.Get(EffectiveCulture, Format);
        fieldHalf!.SetParameters(Name, Disabled, FormScope, CascadedEditContext, ValueExpression);

        // Design point 11 (b), chosen by the user 2026-11-19 (NUM-STA-06): a parameter set re-derives the text only when what
        // the text derives from changed (the value, or the formatter of Format and Culture), so a parent's re-render after
        // an EventCallback leaves it alone, as a React parent whose state did not change does. The field's own requests
        // sync through UpdateState as before.
        bool resync = !ReferenceEquals(formatter, formattedWith) || !Equality.Is(formattedValue, CurrentValue);

        // A changed state notifies the parts; otherwise they are notified for the parameters they read beside the state
        // (the bounds of the steppers, the input's id and mode).
        if (!UpdateState(resync))
        {
            context.Notify();
        }

        // The cascade wraps the consumer's content inside the root's element; it is rebuilt only when the consumer supplied
        // other content, and a parameter set without ChildContent keeps the cascade (the Meter precedent).
        if (cascade is null || (!ReferenceEquals(ChildContent, cascade) && !ReferenceEquals(cascadedContent, ChildContent)))
        {
            cascadedContent = ChildContent;
            cascade = context.Cascade(cascadedContent);
        }

        ChildContent = cascade;
    }

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        // NUM-STA-19: the platform flags are read once per scope from the first after-render, which a prerender never runs
        // (the MenuRootBehavior precedent); a read that fails leaves `numeric`.
        if (firstRender && Platform.Ios is null)
        {
            _ = ReadPlatformAsync();
        }

        // The audit's NUM F3 (2026-12-01): the browser's culture, read from the first interactive after-render, which a
        // prerender never runs; the text is formatted again under it unless the user is typing.
        if (firstRender)
        {
            _ = ReadBrowserCultureAsync();
        }

        // The after-render of an earlier batch: the value goes to the hidden input once the consumer's render brought it, or kept the old one.
        if (AwaitsRender && hiddenValueHandedOver)
        {
            return;
        }

        if (restoresHidden)
        {
            restoresHidden = false;
            fieldHalf!.RestoreHiddenValue();
        }

        double? current = CurrentValue;
        await fieldHalf!.AfterRenderAsync(InputId, mountedInputs > 0, hiddenInput, BoxedValue(), valueVersion, serializedValue, current.HasValue);
        if (!hiddenValueHandedOver && fieldHalf.TwinAttached.IsCompleted)
        {
            hiddenValueHandedOver = true;
        }
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            disposed = true;
            turn?.Rendered();
            fieldHalf?.Dispose();
        }

        base.Dispose(disposing);
    }

    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes) => turn?.Rendered();

    // NUM-STR-01, NUM-DOM-06/07, NUM-ARIA-10; number-field/root/NumberFieldRoot.tsx:500-540.
    /// <inheritdoc />
    protected override void BuildAfterElement(RenderTreeBuilder builder)
    {
        // The handover at attach (ADR 04 Amendments 2026-10-18): the value is rendered until the `form` module owns it.
        if (!hiddenValueHandedOver)
        {
            renderedHiddenValue = serializedValue;
        }

        string? name = EffectiveName;
        builder.OpenElement(0, "input");
        builder.AddAttribute(1, "type", "number");
        builder.AddAttribute(2, "form", Form);
        builder.AddAttribute(3, "name", name);
        builder.AddAttribute(4, "value", renderedHiddenValue);
        builder.AddAttribute(5, "min", Min is double min ? NumberSerializer.Serialize(min) : null);
        builder.AddAttribute(6, "max", Max is double max ? NumberSerializer.Serialize(max) : null);
        builder.AddAttribute(7, "step", (Step ?? default).AttributeText);
        builder.AddAttribute(8, "disabled", EffectiveDisabled);
        builder.AddAttribute(9, "readonly", ReadOnly);
        builder.AddAttribute(10, "required", Required);
        builder.AddAttribute(11, "aria-hidden", "true");
        builder.AddAttribute(12, "tabindex", "-1");
        builder.AddAttribute(13, "style", string.IsNullOrEmpty(name) ? VisuallyHidden.Style : VisuallyHidden.InputStyle);

        // NUM-ARIA-04: the field's description ids without the consumer's, and its invalid state.
        builder.AddAttribute(14, "aria-describedby", fieldHalf!.InField ? fieldHalf.DescribedBy(null) : null);
        builder.AddAttribute(15, "aria-invalid", fieldHalf.AriaInvalid ? "true" : null);
        builder.AddElementReferenceCapture(16, captureHiddenInput);
        builder.CloseElement();
    }

    // NUM-STA-16: the event's Alt key picks the small step, else its Shift key the large step, else the base step.
    /// <summary>Gets the amount a step moves by for the modifiers of the event that triggered it.</summary>
    /// <param name="snapshot">The triggering event, or <see langword="null"/>.</param>
    /// <returns><see cref="SmallStep"/>, <see cref="LargeStep"/> or the base step.</returns>
    internal double GetStepAmount(EventSnapshot? snapshot)
    {
        if (snapshot?.AltKey == true)
        {
            return SmallStep;
        }

        if (snapshot?.ShiftKey == true)
        {
            return LargeStep;
        }

        return (Step ?? default).Amount;
    }

    // NUM-STA-07, NUM-STA-17, NUM-STA-18, NUM-EVT-01..05; number-field/root/NumberFieldRoot.tsx:219-277 (setValue).
    /// <summary>Requests a change of the value.</summary>
    /// <param name="unvalidated">The requested value, before the step pipeline.</param>
    /// <param name="details">The request's details, which carry the reason, the direction and the triggering event.</param>
    /// <returns>A task whose result is <see langword="true"/> when the change was reported and not canceled.</returns>
    internal async Task<bool> SetValueAsync(double? unvalidated, NumberFieldChangeEventDetails details)
    {
        EventReason reason = details.Reason;
        bool isInputReason = reason is EventReason.InputChange or EventReason.InputClear or EventReason.InputBlur or EventReason.InputPaste or EventReason.None;
        bool shouldClamp = !AllowOutOfRange || !isInputReason;
        EventSnapshot snapshot = details.Event;
        double? signedStep = details.Direction is int direction ? GetStepAmount(snapshot) * direction : null;

        double? validated = NumberStepValidation.ToValidatedNumber(
            unvalidated,
            signedStep,
            MinWithDefault,
            MaxWithDefault,
            MinWithZeroDefault,
            Format,
            SnapOnStep,
            snapshot.AltKey,
            shouldClamp);

        double? current = CurrentValue;
        bool shouldFireChange = !Equality.StrictEquals(validated, current)
            || (isInputReason && (!Equality.StrictEquals(unvalidated, current) || !AllowInputSync));

        // The text a step leaves is one the person asked for, whoever writes it (UpdateState).
        int steps = isInputReason ? 0 : 1;
        runningSteps += steps;
        try
        {
            if (shouldFireChange)
            {
                // NUM-EVT-04 (ADR 05 Amendments 2026-12-01): a canceled change of every reason is not stored, typed and cleared
                // text included; the text stays as typed (the caller set it first), as NumberFieldRoot.tsx:251-257 returns.
                if (!await value!.RequestAsync(validated, details, OnValueChange, ValueChanged))
                {
                    return false;
                }

                fieldHalf!.SetDirty(validated);
                HasPendingCommit = true;
            }

            LastChangedValue = validated;

            // Keep the text in sync at once for steps; while the user types the text stays until blur.
            if (AllowInputSync)
            {
                SetInputValue(FormatText(validated));
            }

            // The format can change the text even when the value did not, so the parts render either way.
            UpdateState();
            if (shouldFireChange && (AwaitsRender || !Equality.StrictEquals(validated, value!.Value)))
            {
                // A busy circuit runs the consumer's render after this point (RenderTurn). The next report, a step from the value that
                // render brings, waits for it (RunReportAsync).
                Task reached = (turn ??= new RenderTurn(StateHasChanged)).ReachAsync();
                if (!reached.IsCompleted)
                {
                    requested = validated;
                    if (!ReferenceEquals(awaitedRender, reached))
                    {
                        awaitedRender = reached;
                        ConsumerTasks.Observe(AnswerOnceRenderedAsync(reached), this);
                    }

                    UpdateState();
                }

                return true;
            }

            StateHasChanged();
            return shouldFireChange;
        }
        finally
        {
            runningSteps -= steps;
        }
    }

    // NUM-STA-17; number-field/root/NumberFieldRoot.tsx:279-298 (incrementValue).
    /// <summary>Requests a step of the value.</summary>
    /// <param name="amount">The step amount.</param>
    /// <param name="direction"><c>1</c> to step up, <c>-1</c> to step down.</param>
    /// <param name="currentValue">The value to step from, or <see langword="null"/> to step from <see cref="ValueRef"/>.</param>
    /// <param name="snapshot">The triggering event, or <see langword="null"/>.</param>
    /// <param name="reason">The reason of the step.</param>
    /// <returns>A task whose result is <see langword="true"/> when the change was reported and not canceled.</returns>
    internal Task<bool> IncrementValueAsync(double amount, int direction, double? currentValue, EventSnapshot? snapshot, EventReason reason)
    {
        double? previous = currentValue ?? ValueRef;
        if (previous is not double from)
        {
            // An empty field is seeded with 0 and no direction: the seed is clamped into range but never snapped.
            return SetValueAsync(0, new NumberFieldChangeEventDetails(reason, null, snapshot));
        }

        return SetValueAsync(from + (amount * direction), new NumberFieldChangeEventDetails(reason, direction, snapshot));
    }

    // NUM-API-04, NUM-EVT-05 (onValueCommitted, number-field/root/NumberFieldRoot.tsx:135-140), with track 1's
    // ValueCommittedEventArgs<T> (ADR 08 Amendments 2026-11-18, decision 13 (a)).
    /// <summary>Reports that an interaction ended with a value.</summary>
    /// <param name="committed">The committed value.</param>
    /// <param name="reason">The reason of the interaction.</param>
    /// <param name="snapshot">The event that ended it, or <see langword="null"/>.</param>
    /// <returns>A task that completes when the synchronous part of the consumer's callback has run.</returns>
    /// <remarks>The next report waits for this one, so a save the callback awaits would hold the person's input until it ends.</remarks>
    internal Task CommitAsync(double? committed, EventReason reason, EventSnapshot? snapshot)
    {
        HasPendingCommit = false;
        return OnValueCommitted.HasDelegate
            ? ConsumerTasks.SynchronousPart(OnValueCommitted.InvokeAsync(new ValueCommittedEventArgs<double?>(committed, new GenericEventDetails(reason, snapshot))), this)
            : Task.CompletedTask;
    }

    // NUM-FOC-05 (NumberFieldInput.tsx:131-136): a focus that no consumer vetoed acquires the field's focused flag unless
    // disabled; read-only fields track focus.
    /// <summary>Applies a focus of the visible input.</summary>
    internal void HandleInputFocus()
    {
        if (EffectiveDisabled)
        {
            return;
        }

        fieldHalf!.HandleFocus();
    }

    // NUM-EVT-06..09, NUM-FRM-07, NUM-FRM-09, NUM-EDGE-05 (NumberFieldInput.tsx:137-230, the onBlur handler).
    // The text is the field's own (Base UI's `inputValue` state), which the reports before this one brought up to date: the
    // page may still show the text before a step that C# answered while the blur was on its way.
    /// <summary>Applies a blur of the visible input: touched and focused, then the commit of the field's text.</summary>
    /// <param name="revision">The revision of the module's report, echoed in the next options.</param>
    /// <param name="snapshot">The blur.</param>
    /// <returns>A task that completes when the commit and its callbacks have run.</returns>
    internal async Task HandleInputBlurAsync(int revision, EventSnapshot snapshot)
    {
        echoedRevision = Math.Max(echoedRevision, revision);
        if (EffectiveDisabled)
        {
            return;
        }

        // ADR 05 Amendments 2026-12-03: the reaction to the value typed before the blur runs before the blur's commit.
        fieldHalf!.FlushValueReaction(BoxedValue(), valueVersion, serializedValue, CurrentValue.HasValue);
        fieldHalf.HandleBlur();
        if (ReadOnly)
        {
            Refresh();
            return;
        }

        bool hadManualInput = !AllowInputSync;
        bool hadPendingProgrammaticChange = HasPendingCommit;
        AllowInputSync = true;
        double? value = CurrentValue;
        bool onBlurMode = fieldHalf.InField && fieldHalf.ValidationMode == ValidationMode.OnBlur;
        string text = inputValue;

        if (NumberParser.IsBlank(text))
        {
            NumberFieldChangeEventDetails clearDetails = new(EventReason.InputClear, null, snapshot);
            await SetValueAsync(null, clearDetails).ConfigureAwait(true);
            if (clearDetails.IsCanceled)
            {
                return;
            }

            if (onBlurMode)
            {
                await fieldHalf.CommitAsync(null).ConfigureAwait(true);
            }

            if (hadManualInput || hadPendingProgrammaticChange || value is not null)
            {
                await CommitAsync(null, EventReason.InputClear, snapshot).ConfigureAwait(true);
            }

            return;
        }

        // NumberFieldInput.tsx:175-178 returns without a render, so the text stays as typed until a later render re-derives
        // it (inside a field, the touched and focused flags render at once, as Base UI's field context does).
        if (ParseText(text) is not double parsed)
        {
            return;
        }

        // Intl's default precision is applied only when the format opts into rounding.
        bool hasRoundingOptions = NumberStepValidation.HasRoundingOptions(Format);
        double? committed = !hadManualInput && !hasRoundingOptions
            ? value
            : hasRoundingOptions ? NumberStepValidation.RemoveFloatingPointErrors(parsed, Format) : parsed;
        bool shouldUpdateValue = !Equality.StrictEquals(value, committed) || value.HasValue != committed.HasValue;
        bool shouldCommit = hadManualInput || shouldUpdateValue || hadPendingProgrammaticChange;

        double? committedValue = committed;
        if (shouldUpdateValue)
        {
            NumberFieldChangeEventDetails changeDetails = new(EventReason.InputBlur, null, snapshot);
            fieldHalf.BlockRevalidation(true);
            await SetValueAsync(committed, changeDetails).ConfigureAwait(true);
            if (changeDetails.IsCanceled)
            {
                fieldHalf.BlockRevalidation(false);
                return;
            }

            committedValue = LastChangedValue;
            if (Equality.StrictEquals(committedValue, value) && committedValue.HasValue == value.HasValue)
            {
                fieldHalf.BlockRevalidation(false);
            }
        }

        if (onBlurMode)
        {
            // IOD2005: the validation commit takes the value in an object slot, once per blur (the RadioGroup precedent).
#pragma warning disable IOD2005
            await fieldHalf.CommitAsync(committedValue is double number ? number : null).ConfigureAwait(true);
#pragma warning restore IOD2005
        }

        if (shouldCommit)
        {
            await CommitAsync(committedValue, EventReason.InputBlur, snapshot).ConfigureAwait(true);
        }

        // Normalize only the displayed text.
        SetInputValue(FormatText(committedValue));
        Refresh();
    }

    // NUM-KEY-07 (decision 7 (a)): the keydown gate's set, recomputed only when the formatter or the minus rule changes.
    /// <summary>Gets the characters other than numerals the visible input accepts.</summary>
    /// <returns>The allowed characters for the current culture, format and bounds.</returns>
    internal string AllowedCharacters()
    {
        NumberFormatter current = Formatter;
        bool allowMinus = MinWithDefault < 0 || AllowOutOfRange;
        if (!ReferenceEquals(current, allowedFor) || allowMinus != allowedMinus || allowedCharacters is null)
        {
            allowedCharacters = NumberInputCharacters.Allowed(EffectiveCulture, Format, allowMinus);
            allowedFor = current;
            allowedMinus = allowMinus;
        }

        return allowedCharacters;
    }

    // NUM-KEY-01, NUM-KEY-02, NUM-KEY-12 (NumberFieldInput.tsx:351-404): the module prevented the key; C# steps.
    /// <summary>Applies a step key pressed in the visible input.</summary>
    /// <param name="key">The key: <c>ArrowUp</c>, <c>ArrowDown</c>, <c>Home</c> or <c>End</c>.</param>
    /// <param name="revision">The revision of the module's report, echoed in the next options.</param>
    /// <param name="snapshot">The keydown.</param>
    /// <returns>A task that completes when the step and its commit have run.</returns>
    internal async Task HandleKeyStepAsync(string key, int revision, EventSnapshot snapshot)
    {
        echoedRevision = Math.Max(echoedRevision, revision);
        if (EffectiveDisabled || ReadOnly)
        {
            Refresh();
            return;
        }

        bool hadManualInput = !AllowInputSync;
        bool isStepKey = key is "ArrowUp" or "ArrowDown";
        double? bound = key switch
        {
            "Home" => Min,
            "End" => Max,
            _ => null,
        };
        if (!isStepKey && bound is null)
        {
            Refresh();
            return;
        }

        double? currentValue = hadManualInput ? ParseText(inputValue) : null;
        AllowInputSync = true;
        bool changed;
        if (isStepKey)
        {
            if (!hadManualInput)
            {
                LastChangedValue = ValueRef;
            }

            changed = await IncrementValueAsync(GetStepAmount(snapshot), key == "ArrowUp" ? 1 : -1, currentValue, snapshot, EventReason.Keyboard).ConfigureAwait(true);
        }
        else
        {
            changed = await SetValueAsync(bound, new NumberFieldChangeEventDetails(EventReason.Keyboard, null, snapshot)).ConfigureAwait(true);
        }

        if (changed)
        {
            await CommitAsync(LastChangedValue, EventReason.Keyboard, snapshot).ConfigureAwait(true);
        }

        Refresh();
    }

    // NUM-EVT-13, NUM-EVT-15, NUM-EDGE-06 (NumberFieldInput.tsx:225-262): the text is shown as typed; a parse requests it.
    /// <summary>Applies an edit of the visible input, or a move of its caret while it did not show the field's text.</summary>
    /// <param name="report">The module's report.</param>
    /// <returns>A task that completes when the request has run.</returns>
    internal async Task HandleInputChangeAsync(NumberFieldChangeReport report)
    {
        echoedRevision = Math.Max(echoedRevision, report.Revision);
        if (EffectiveDisabled || ReadOnly)
        {
            Refresh();
            return;
        }

        NumberFieldEdit? edit = report.Edit;
        (bool behind, string text, NumberFieldCaret caret) = Make(edit, report.Text, report.Seen);

        // NUM-KEY-08, NUM-KEY-09: where the page shows the field's text, the module prevents a second symbol's key.
        if (edit is { Unjudged: true } && NumberInputCharacters.Repeats(edit.Insert, inputValue, text, Formatter.LocaleDetails()))
        {
            WriteText(inputValue, behind ? textCaret : new(edit.Start, edit.End));
            Refresh();
            return;
        }

        // A move, or a key that found nothing to remove: React's onChange fires for a new text alone.
        if (edit is not null && string.Equals(text, inputValue, StringComparison.Ordinal))
        {
            if (behind)
            {
                WriteText(text, caret);
            }

            Refresh();
            return;
        }

        // NumberFieldInput.tsx:237 marks the text as typed before it checks the characters, so a reverted edit (an IME
        // commit, a drop, a script) still makes the next step parse the text the input shows (audit finding F13).
        AllowInputSync = false;

        // C# runs the module's character test again: a text it would not accept goes back to the last accepted one.
        bool blank = NumberParser.IsBlank(text);
        if (report.Rejected || (!blank && !NumberInputCharacters.IsAllowedText(text, AllowedCharacters())))
        {
            Refresh();
            return;
        }

        if (behind)
        {
            WriteText(text, caret);
        }
        else
        {
            inputValue = text;
            shownText = text;
        }

        if (blank)
        {
            await SetValueAsync(null, new NumberFieldChangeEventDetails(EventReason.InputClear, null, report.Event)).ConfigureAwait(true);
        }
        else if (ParseText(text) is double parsed)
        {
            await SetValueAsync(parsed, new NumberFieldChangeEventDetails(EventReason.InputChange, null, report.Event)).ConfigureAwait(true);
        }

        Refresh();
    }

    // NUM-EVT-13, NUM-EVT-16 (NumberFieldInput.tsx:406-445): a spliced paste that parses is requested and shown.
    /// <summary>Applies a paste into the visible input.</summary>
    /// <param name="report">The module's report.</param>
    /// <returns>A task that completes when the request has run.</returns>
    internal async Task HandleInputPasteAsync(NumberFieldPasteReport report)
    {
        // Audit finding F4: the paste's revision is echoed whatever happens to it, or the module, a revision ahead, drops
        // every later text C# sends; a paste that does not parse changes nothing and the text stays as it was.
        echoedRevision = Math.Max(echoedRevision, report.Revision);
        (_, string text, NumberFieldCaret caret) = Make(report.Edit, report.Text, report.Seen);
        if (EffectiveDisabled || ReadOnly || ParseText(text) is not double parsed)
        {
            Refresh();
            return;
        }

        AllowInputSync = false;

        // NumberFieldInput.tsx:450-451 sets the value and the text in one React batch; here the change's own render (on
        // WebAssembly, inside the request) must already carry the spliced text, or the module sees the old text answer its
        // paste and drops the caret it was to restore. The caret goes behind the pasted text, also when that is the text it
        // replaced (NumberFieldRoot.tsx:275, `forceRender`).
        WriteText(text, caret);
        await SetValueAsync(parsed, new NumberFieldChangeEventDetails(EventReason.InputPaste, null, report.Event)).ConfigureAwait(true);
        Refresh();
    }

    // NUM-PTR-07 (NumberFieldRoot.tsx's wheel listener): the module prevented the scroll; C# steps and commits.
    /// <summary>Applies a wheel step of the focused input.</summary>
    /// <param name="direction"><c>1</c> to step up, <c>-1</c> to step down.</param>
    /// <param name="snapshot">The wheel event.</param>
    /// <param name="revision">The revision of the module's report, echoed in the next options; 0 for none.</param>
    /// <returns>A task that completes when the step and its commit have run.</returns>
    internal async Task HandleWheelStepAsync(int direction, EventSnapshot snapshot, int revision = 0)
    {
        echoedRevision = Math.Max(echoedRevision, revision);
        if (EffectiveDisabled || ReadOnly || !AllowWheelScrub)
        {
            return;
        }

        AllowInputSync = true;
        if (await IncrementValueAsync(GetStepAmount(snapshot), direction, null, snapshot, EventReason.Wheel).ConfigureAwait(true))
        {
            await CommitAsync(LastChangedValue, EventReason.Wheel, snapshot).ConfigureAwait(true);
        }
    }

    // NUM-PTR-11 (NumberFieldScrubArea.tsx:238-258): the pointer crossed a scrub area's sensitivity; the module reports the
    // crossing move's delta on the scrub axis, and C# steps by it times the move's modifier amount (NUM-STA-16).
    /// <summary>Applies a scrub step.</summary>
    /// <param name="delta">The move's delta on the scrub axis, upward positive when vertical.</param>
    /// <param name="revision">The revision of the module's report, echoed in the input's next options.</param>
    /// <param name="snapshot">The pointermove.</param>
    /// <returns>A task that completes when the step has run.</returns>
    internal async Task HandleScrubStepAsync(double delta, int revision, EventSnapshot snapshot)
    {
        echoedRevision = Math.Max(echoedRevision, revision);
        double raw = delta * GetStepAmount(snapshot);
        if (EffectiveDisabled || ReadOnly || raw == 0)
        {
            Refresh();
            return;
        }

        AllowInputSync = true;
        await IncrementValueAsync(Math.Abs(raw), raw >= 0 ? 1 : -1, null, snapshot, EventReason.Scrub).ConfigureAwait(true);
        Refresh();
    }

    // NUM-PTR-13, NUM-EVT-05 (NumberFieldScrubArea.tsx:170-182): every release commits, even when nothing changed.
    /// <summary>Applies the end of a scrub.</summary>
    /// <param name="snapshot">The pointerup.</param>
    /// <returns>A task that completes when the commit has run.</returns>
    internal async Task HandleScrubEndAsync(EventSnapshot snapshot)
    {
        SetScrubbing(false);
        await CommitAsync(LastChangedValue ?? ValueRef, EventReason.Scrub, snapshot).ConfigureAwait(true);
    }

    // NUM-FRM-05 (NumberFieldRoot.tsx:510-530): the browser autofilled the hidden input.
    /// <summary>Applies an autofill of the hidden input.</summary>
    /// <param name="value">The hidden input's number, or <see langword="null"/>.</param>
    /// <param name="snapshot">The hidden input's change event.</param>
    /// <returns>A task that completes when the request has run.</returns>
    internal async Task HandleAutofillAsync(double? value, EventSnapshot snapshot)
    {
        if (EffectiveDisabled || ReadOnly)
        {
            return;
        }

        double? before = CurrentValue;
        await SetValueAsync(value, new NumberFieldChangeEventDetails(EventReason.None, null, snapshot)).ConfigureAwait(true);
        restoresHidden = AwaitsRender;

        // A canceled or clamped autofill that left the stored value as it was renders nothing, so the hidden input would keep
        // the browser's number (audit finding F12); a changed value reaches it with the render.
        double? stored = CurrentValue;
        if (SameValue(stored, before) && !SameValue(stored, value))
        {
            fieldHalf!.RestoreHiddenValue();
        }

        fieldHalf!.ClearErrors();

        // NumberFieldRoot.tsx:519: validate the stored (clamped) value, or the autofilled one when nothing was stored.
        double? validated = LastChangedValue ?? value;
        // IOD2005: the validation takes the value in an object slot, once per autofill (the RadioGroup precedent).
#pragma warning disable IOD2005
        fieldHalf.ValidateChange(validated is double number ? number : null);
#pragma warning restore IOD2005
    }

    // NUM-I18N-02, NUM-I18N-03: no Culture infers Arabic or Chinese from the digits, else parses under the browser's locale.
    /// <summary>Parses a text of the visible input under the root's culture and format.</summary>
    /// <param name="text">The text.</param>
    /// <returns>The number, or <see langword="null"/> when the text is not a finite number.</returns>
    internal double? ParseText(string text) => NumberParser.Parse(text, Culture, Format, BrowserCulture.Reported);

    /// <summary>Sets the text the visible input shows.</summary>
    /// <param name="text">The text.</param>
    internal void SetInputValue(string text)
    {
        if (!string.Equals(inputValue, text, StringComparison.Ordinal))
        {
            inputValue = text;
        }
    }

    // NUM-I18N-01 with the cache of NUM-I18N-13: the same value under the same formatter is not formatted again.
    /// <summary>Formats a value under the current culture and format.</summary>
    /// <param name="number">The value, or <see langword="null"/>.</param>
    /// <returns>The formatted text, or <see cref="string.Empty"/> for <see langword="null"/>.</returns>
    internal string FormatText(double? number)
    {
        NumberFormatter current = Formatter;
        if (ReferenceEquals(current, formattedWith) && Equality.Is(formattedValue, number))
        {
            return formattedText;
        }

        formattedWith = current;
        formattedValue = number;
        formattedText = number is double n ? current.Format(n) : string.Empty;
        return formattedText;
    }

    // NUM-FRM-06: the Input registers the field control; more than one is unsupported (§16 item 8), so the count only says
    // whether one is mounted.
    /// <summary>Records that a <see cref="NumberFieldInput"/> mounted or unmounted.</summary>
    /// <param name="mounted"><see langword="true"/> when one mounted; <see langword="false"/> when one left.</param>
    internal void SetInputMounted(bool mounted)
    {
        mountedInputs += mounted ? 1 : -1;
    }

    // ADR 05 Amendments 2026-11-18 item 2: the value enters the form registry's object slots boxed once per commit, never per
    // render (the RadioGroup precedent).
    /// <summary>Gets the value boxed once per committed value.</summary>
    /// <returns>The boxed value, or <see langword="null"/> while it is <see langword="null"/>.</returns>
    internal object? BoxedValue() => boxedValue;

        // NUM-STA-15: a scrub area's start and end (the `number-field` module's scrub role).
    /// <summary>Sets whether a scrub area of the field is being scrubbed, and renders the change.</summary>
    /// <param name="value"><see langword="true"/> while a scrub is in progress.</param>
    internal void SetScrubbing(bool value)
    {
        if (scrubbing != value)
        {
            scrubbing = value;
            Refresh();
        }
    }

    // Audit findings F5 and F6 (2026-12-01). Base UI's handlers are synchronous, so one event's effects end before the next
    // event's begin; a report's handler here can await (an async OnValueChange or @bind-Value:after, the onBlur validation's
    // round trip to the `form` module), and the next report would then run on half-done state. The reports of the field's
    // modules (the input, the scrub areas, the steppers) run one at a time in arrival order, and a handler's exception goes
    // to the renderer, so an error boundary sees it, as Base UI's uncaught error would surface.
    /// <summary>Runs the handler of a report from one of the field's modules after the reports before it.</summary>
    /// <param name="handler">The handler.</param>
    internal void Report(Func<Task> handler) => Report(0, handler);

    /// <summary>
    /// Runs the handler of a report in the input's line after the reports before it, and makes sure its revision is echoed to
    /// the module afterwards, whatever path the handler took.
    /// </summary>
    /// <param name="report">The report.</param>
    /// <param name="handler">The handler.</param>
    internal void Report(NumberFieldLineReport report, Func<Task> handler)
    {
        // ADR 21 Amendments 2026-12-30, "no report ahead of one the connection took": taken now, this one would pass for the ones that are
        // missing. The module sends them all again, in their order.
        if (!Leaves(report))
        {
            Report(report.Revision, handler);
        }
    }

    /// <summary>Tells whether C# leaves a report for now, as it came ahead of one the connection took.</summary>
    /// <param name="report">The report.</param>
    /// <returns><see langword="true"/> for one that comes again.</returns>
    internal bool Leaves(NumberFieldLineReport report) => report.After > receivedRevision;

    /// <summary>Tells whether C# does what a report says now.</summary>
    /// <param name="report">The report.</param>
    /// <returns><see langword="false"/> for one C# has had already, and for one it leaves.</returns>
    internal bool IsNext(NumberFieldLineReport report) => (report.Revision == 0 || report.Revision > receivedRevision) && !Leaves(report);

    // ADR 04 Amendments 2026-12-25, "the application's event behind edits that wait for a render": Blazor calls the application's handler for a
    // press or a key right after this, and in Base UI every edit before that event has been made by then.
    /// <summary>Makes the reports that wait for a held back render now, on the values the consumer took.</summary>
    internal void MakeReportsNow()
    {
        passedReports = receivedReports;
        turn?.GoAhead();
    }

    /// <summary>Starts the line of revisions anew, for the module that attaches to a new input.</summary>
    internal void RestartReports()
    {
        receivedRevision = 0;
        echoedRevision = 0;
        refreshedRevision = 0;
    }

    /// <summary>Re-renders the root and its parts after a change of the fields a part renders.</summary>
    /// <param name="syncText">Whether the text follows the value again, where it does.</param>
    internal void Refresh(bool syncText = true)
    {
        refreshedRevision = echoedRevision;

        // The parts render fields beside the state (the echoed revision, the bounds), so they are told either way.
        if (!UpdateState(syncText))
        {
            context.Notify();
        }

        StateHasChanged();
    }

    private void Report(int revision, Func<Task> handler)
    {
        // A connection that dropped can have taken a report or its answer, so the module sends the report again: what it says
        // is done once, and the answer comes behind the handler, which can still run.
        if (revision != 0 && revision <= receivedRevision)
        {
            handler = AnswerAgainAsync;
        }
        else if (revision != 0)
        {
            receivedRevision = revision;
        }

        // A twin's callback runs on the renderer's dispatcher (the circuit's on Server, which invokes .NET from JS through
        // it; the one thread on WebAssembly), so the chain is extended in place, with no lock and no dispatch to allocate.
        reports = RunReportAsync(reports, revision, ++receivedReports, handler);
    }

    // Returns whether the state changed; a new record is made only then (ADR 16 rule 7), and the parts are told first, so
    // they render in the same batch as the root.
    private bool UpdateState(bool syncText = true)
    {
        double? current = CurrentValue;

        // Base UI's useValueAsRef: the value a step starts from is the rendered value; a stepper moves it ahead within one
        // interaction after this point (NUM-PTR-05).
        ValueRef = current;

        if (valueVersion == 0 || !Equality.StrictEquals(versionedValue, current) || versionedValue.HasValue != current.HasValue)
        {
            valueVersion++;
            versionedValue = current;

            // IOD2005: FieldControlRegistration.Value and FieldValidationArguments.Value are object slots; the boxing
            // happens once per committed value here, the RadioGroup precedent (ADR 05 Amendments 2026-10-22, 2026-11-18).
#pragma warning disable IOD2005
            boxedValue = current is double number ? number : null;
#pragma warning restore IOD2005

            // The hidden input's value, serialized once per committed value for the `form` and `number-field` modules.
            serializedValue = Serialize(current);
        }

        // NUM-STA-06: while sync is allowed the text is the formatted value after every update of the field's own.
        if (AllowInputSync && syncText)
        {
            SetInputValue(FormatText(current));
        }

        // The text to render is another one than the input has: writing it puts the caret at its end.
        if (!string.Equals(shownText, inputValue, StringComparison.Ordinal))
        {
            if (shownText is not null)
            {
                textVersion++;
                textCaret = NumberFieldCaret.After(inputValue);
                if (runningSteps > 0)
                {
                    personVersion = textVersion;
                }
            }

            shownText = inputValue;
        }

        FieldStateSnapshot snapshot = fieldHalf!.Snapshot;
        bool disabled = snapshot.Disabled;

        // ADR 19 decision 8: the parts render from the notification either way (Refresh).
        context.Validating = snapshot.Validating;
        if (state is { } previous
            && Equality.StrictEquals(previous.Value, current)
            && previous.Value.HasValue == current.HasValue
            && ReferenceEquals(previous.InputValue, inputValue)
            && previous.Required == Required
            && previous.Disabled == disabled
            && previous.ReadOnly == ReadOnly
            && previous.Scrubbing == scrubbing
            && previous.Touched == snapshot.Touched
            && previous.Dirty == snapshot.Dirty
            && previous.Valid == snapshot.Valid
            && previous.Filled == snapshot.Filled
            && previous.Focused == snapshot.Focused)
        {
            return false;
        }

        state = new NumberFieldRootState(current, inputValue, Required, disabled, ReadOnly, scrubbing, snapshot.Touched, snapshot.Dirty, snapshot.Valid, snapshot.Filled, snapshot.Focused);

        // The parts render from the notification, the input with the echoed revision (Report's guarantee).
        refreshedRevision = echoedRevision;
        context.SetState(state);
        return true;
    }

    // Settled by the release-readiness work 2026-12-16, the owner may overturn it (NUM-EVT-15, NUM-EVT-16). Base UI's field
    // has one text, so a digit typed after ArrowUp lands in the stepped text. On Server the page shows that text a round trip
    // later, and a person types meanwhile: taken as the whole text, the edit undid the step (5, ArrowUp, 3 gave 53). The
    // reports arrive in the order the person made them, so what the keys did is done again in the field's own text, at the
    // caret that text has; everything that reaches the circuit after a key finds it made. The parser, the formatter and the
    // value stay here alone.
    /// <summary>Gets the text a report leaves in the field, and its caret.</summary>
    /// <param name="edit">What the person did, or <see langword="null"/> for a text written whole.</param>
    /// <param name="text">The text the input shows after it.</param>
    /// <param name="seen">The version of the text the input showed before it.</param>
    /// <returns>Whether the input showed an older text than the field's, the text, and the caret.</returns>
    private (bool Behind, string Text, NumberFieldCaret Caret) Make(NumberFieldEdit? edit, string text, int seen)
    {
        bool behind = seen != textVersion;
        if (edit is null)
        {
            return (behind, text, NumberFieldCaret.After(text));
        }

        // The app or the browser's locale changed the text, and the page showed all the person had done: an edit that left
        // nothing of that text, such as a number typed over the selected one, leaves nothing of this one either.
        if (behind && seen >= personVersion && edit.Move is null && string.Equals(edit.Insert, text, StringComparison.Ordinal))
        {
            return (true, text, NumberFieldCaret.After(text));
        }

        (string made, NumberFieldCaret caret) = edit.MakeIn(inputValue, behind ? textCaret : new(edit.Start, edit.End));
        return (behind, behind ? made : text, caret);
    }

    /// <summary>Sets the text and the caret the input has yet to take, so a report made before it took them is done again in that text.</summary>
    /// <param name="text">The text.</param>
    /// <param name="caret">The caret.</param>
    private void WriteText(string text, NumberFieldCaret caret)
    {
        inputValue = text;
        shownText = text;
        textCaret = caret;
        textVersion++;
        personVersion = textVersion;
    }

    private static string Serialize(double? number) => number is double n ? NumberSerializer.Serialize(n) : string.Empty;

    private static bool SameValue(double? left, double? right) => left.HasValue == right.HasValue && Equality.StrictEquals(left, right);

    private async Task ReadPlatformAsync()
    {
        try
        {
            await Platform.EnsureAsync(JSRuntime).ConfigureAwait(true);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            return;
        }

        if (Platform.Ios == true)
        {
            await InvokeAsync(context.Notify).ConfigureAwait(true);
        }
    }

    // The audit's NUM F3 (2026-12-01; shared-utilities.md §10 item 14): once the browser's culture is read, a root with no
    // Culture formats under it as a new Culture parameter does: the formatter is resolved again, the input's allowed
    // characters and separators are sent again, and the text is re-derived only while it follows the value (NUM-STA-06), so
    // a text the user is typing stays as typed.
    private async Task ReadBrowserCultureAsync()
    {
        Task applying = BrowserCulture.ApplyWhenReportedAsync(JSRuntime, InvokeAsync, ApplyBrowserCulture);
        try
        {
            await applying.ConfigureAwait(true);
        }
        catch (Exception exception) when (!applying.IsCanceled && !disposed)
        {
            await DispatchExceptionAsync(exception).ConfigureAwait(true);
        }
    }

    private void ApplyBrowserCulture(CultureInfo culture)
    {
        if (disposed || Culture is not null)
        {
            return;
        }

        formatter = NumberFormatter.Get(culture, Format);
        Refresh();
    }

    // The render brought no parameters where the consumer that took the value is not the part's parent, and refused it.
    private void TakeRenderedValue()
    {
        if (AwaitsRender)
        {
            awaitedRender = null;
            Refresh();
        }
    }

    private async Task AnswerOnceRenderedAsync(Task reached)
    {
        await reached.ConfigureAwait(true);
        if (!disposed && ReferenceEquals(awaitedRender, reached))
        {
            TakeRenderedValue();
        }
    }

    private Task AnswerAgainAsync()
    {
        RepeatedReports++;
        Refresh(syncText: false);
        return Task.CompletedTask;
    }

    // The chain of Report. Each run routes its handler's exception to the renderer, and a fault of the run before (the
    // renderer's own dispatch failing) never stops the chain: the review of the audit fixes, 2026-12-01.
    private async Task RunReportAsync(Task previous, int revision, int number, Func<Task> handler)
    {
        try
        {
            await previous.ConfigureAwait(true);
        }
        catch (Exception exception) when (exception is not OutOfMemoryException)
        {
            // The run before reported its own fault, or could not; this report runs either way.
        }

        try
        {
            if (AwaitsRender && number > passedReports && !disposed)
            {
                await turn!.ReachOrGoAheadAsync().ConfigureAwait(true);
                if (number > passedReports && !disposed)
                {
                    TakeRenderedValue();
                }
            }

            await handler().ConfigureAwait(true);
        }
        catch (Exception exception) when (exception is not OutOfMemoryException)
        {
            await DispatchExceptionAsync(exception).ConfigureAwait(true);
        }
        finally
        {
            // A path that returned before rendering (disabled, a text that does not parse, a canceled request) or threw still
            // echoes the report's revision, so the module neither drops C#'s next text nor holds a submit for an answer that
            // never comes (audit finding F7). The echo leaves the text alone: the one a canceled blur keeps is not the value's
            // (NUM-STA-06, design point 11 (b)).
            if (revision > refreshedRevision)
            {
                echoedRevision = Math.Max(echoedRevision, revision);
                Refresh(syncText: false);
            }
        }
    }
}
