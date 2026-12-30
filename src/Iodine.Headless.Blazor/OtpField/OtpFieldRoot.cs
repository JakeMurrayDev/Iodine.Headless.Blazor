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

// Base UI's OTPField.Root (otp-field/root/OTPFieldRoot.tsx); the contract is docs/components/otp-field.md (issue 278, M6
// track 7).
// - A `div role="group"` followed by a visually hidden `<input type="text">` that carries the whole value, rendered only while
//   Length is a positive integer (BuildAfterElement; OTP-STR-01, OTP-DOM-20..26).
// - The value is a Controlled<string> fixed at the first parameter set (OTP-STA-01, OTP-EDGE-06). The rendered value is
//   always the normalization of the stored or controlled one (OTP-STA-06, OTP-EDGE-14), re-derived when the value,
//   Length, ValidationType or NormalizeValue changed, never with a callback.
// - The slots register with the root's CompositeListBehavior (registration-only, the TabsRoot precedent) and take their
//   index from its render-order counter until the module's order report (OTP-STR-03, OTP-EDGE-10/11; CMP-STA-16).
// - The store of OTP §4: the last focused index, the focused flag and its owner slot (OTP-FOC-02, OTP-FOC-07, OTP-FOC-09).
// - The `otp-field` module attaches to the root element after the composite list (design point 6 (a)); its edit reports
//   become Base UI's requests (OTPFieldRoot.tsx:228-266 `setValue`, OTPFieldInput.tsx:101-133 and :256-303), each echoed
//   by its revision so the update restores the slots (the revision rule, ADR 04 Amendments 2026-11-18, decision 6). On
//   WebAssembly the edit decision runs the slot's consumer handler, then the request, inside the dispatch (design points 1
//   and 2 (a), chosen by the user 2026-11-19).
// - Cancel() keeps the value for every reason, typing and clearing included (OTP-EVT-04 as written; the Tabs, ScrollArea and
//   OtpField audit of 2026-12-01, F5, and ADR 05 Amendments 2026-12-01, which take OtpField out of decision 9 (a)). A canceled
//   edit the module acted on ahead rolls the slots and focus back (design point 4 (a)).
// - Edits run one at a time in the order the module reported them, each after the previous one's request finished, so an
//   edit reads the value the one before it committed even when the consumer's OnValueChange awaits (audit F2; the Slider's
//   request queue).
// - Inside a field the root is the field's control through OtpFieldField (OTP §8; ADR 05 Amendments 2026-11-18 item 2).
// - aria-labelledby and aria-describedby are read from the consumer's attributes and replaced in FinishAttributes, so they
//   are consumed rather than forwarded (OTP-ARIA-02..05, OTP-EDGE-13; ADR 08 Amendments 2026-11-18).
/// <summary>
/// Represents a one-time code field: Base UI's <c>OTPField.Root</c>, rendered as a <c>div</c> with the <c>group</c> role,
/// followed by a visually hidden <c>input</c> that holds the whole code for forms, native validation and autofill.
/// </summary>
/// <remarks>
/// <para>
/// Place one <see cref="OtpFieldInput"/> per character inside it, in any layout, optionally separated by
/// <see cref="OtpFieldSeparator"/>. The slots take their position from the order they render in.
/// </para>
/// <para>
/// The value is the consumer's when <see cref="Value"/> is supplied at the first render (<c>@bind-Value</c> works), and
/// the field's own otherwise, starting from <see cref="DefaultValue"/>. Every value is cleaned before it is used: whitespace
/// is removed, characters outside <see cref="ValidationType"/> are dropped, <see cref="NormalizeValue"/> runs, and the
/// result is cut to <see cref="Length"/> characters.
/// </para>
/// </remarks>
public sealed partial class OtpFieldRoot : PartBase<OtpFieldRootState>
{
    private const string DefaultTag = "div";
    private const string AriaLabelledBy = "aria-labelledby";
    private const string AriaDescribedBy = "aria-describedby";

    private static readonly StateAttributesMapping<OtpFieldRootState> s_mapping = FieldValidityMapping.Create<OtpFieldRootState>();

    private readonly OtpFieldRootContext context;
    private readonly Action fieldChanged;
    private readonly Action<ElementReference> captureHiddenInput;
    private readonly Func<OtpFieldEditReport, Task> handleEdit;
    private readonly Func<FormAutofillReport, Task> handleAutofill;
    private Controlled<string>? value;
    private OtpFieldField? fieldHalf;
    private CompositeListBehavior? slots;
    private ElementReference? hiddenInput;
    private string? renderedHiddenValue;
    private bool hiddenValueHandedOver;
    private string? controlId;
    private string? normalizedFrom;
    private int normalizedLength = -1;
    private OtpFieldValidationType normalizedType;
    private Func<string, string>? normalizedWith;
    private string normalized = string.Empty;
    private int valueVersion;
    private string? versionedValue;
    private int mountedSlots;
    private bool focused;
    private int focusedIndex;
    private object? focusOwner;
    private string? labelFallbackId;
    private readonly List<OtpFieldInput> slotParts = [];
    private readonly TaskCompletionSource attachedSource = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private OtpFieldTwin? twin;
    private TwinHandle<OtpFieldOptions>? handle;
    private OtpFieldOptions? sentOptions;
    private int editRevision;
    private bool answersAgain;
    private bool rollback;
    private int pendingFocusIndex = -1;
    private string? pendingFocusValue;
    private int pendingFocusVersion;
    private int pendingFocusEdit;
    private OtpFieldFocusRequest? focusRequest;
    private int focusRequestEdit;
    private int followingEdit;
    private int editedIndex;
    private int editedFocusIndex;
    private string? editedValue;
    private RenderTurn? turn;
    private string? heldValue;
    private bool leftWhileHeld;
    private int receivedEdit;
    private int passedEdit;
    private string? pendingCompleteValue;
    private GenericEventDetails? pendingCompleteDetails;
    private int pendingCompleteVersion;
    private int submitRevision;
    private string? submitValue;
    private int processedVersion;
    private OtpFieldRootState? state;
    private RenderFragment? cascade;
    private RenderFragment? cascadedContent;
    private Task edits = Task.CompletedTask;

    /// <summary>Initializes a new instance of the <see cref="OtpFieldRoot"/> class.</summary>
    public OtpFieldRoot()
    {
        context = new OtpFieldRootContext(this);
        fieldChanged = Refresh;
        captureHiddenInput = element => hiddenInput = element;
        handleEdit = HandleEditAsync;
        handleAutofill = HandleAutofillAsync;
    }

    [Inject]
    private ILogger<OtpFieldRoot> Logger { get; set; } = null!;

    [Inject]
    private PartIdGenerator IdGenerator { get; set; } = null!;

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    [Inject]
    private DefaultFormScope Formless { get; set; } = null!;

    [Inject]
    private OtpFieldDevelopmentLog DevelopmentLog { get; set; } = null!;

    // OTP-ARIA-03, OTP-ARIA-04 (useAriaLabelledBy): the field label's id, else the native label of slot 0.
    private string? ResolvedLabel => fieldHalf!.FieldLabelId ?? labelFallbackId;

    // Variant (ii) (decision 6 (a)): the optimistic advance needs built-in validation, no custom normalization and the
    // field's own value.
    private bool Optimistic => !value!.IsControlled && NormalizeValue is null && SlotPattern is not null;

    // The value of the last edit the consumer took, whose render a busy circuit still holds back, or the value shown.
    private string LatestValue => heldValue ?? normalized;

    [CascadingParameter]
    private FieldRootContext? FieldContext { get; set; }

    [CascadingParameter]
    private IFormScope? FormScope { get; set; }

    [CascadingParameter]
    private EditContext? CascadedEditContext { get; set; }

    [CascadingParameter]
    private DirectionProviderContext? Direction { get; set; }

    // OTP-API-01; ADR 08 Amendments 2026-11-18: an int, so a non-integer length cannot be expressed.
    /// <summary>Gets or sets the number of slots.</summary>
    /// <value>
    /// The number of characters the code has. It cuts the value, decides when the code is complete and sizes the hidden
    /// input's constraints; render this many <see cref="OtpFieldInput"/> parts.
    /// </value>
    [Parameter]
    [EditorRequired]
    public int Length { get; set; }

    // OTP-API-02; ADR 05 §2 and Amendments 2026-11-18 item 2.
    /// <summary>Gets or sets the value, when the consumer owns it.</summary>
    /// <value>
    /// The code, cleaned before it is shown; <see langword="null"/> is shown as empty. Supplying it at the first render makes
    /// the value the consumer's for the lifetime of the field: a change then only raises <see cref="OnValueChange"/> and
    /// <see cref="ValueChanged"/>.
    /// </value>
    [Parameter]
    public string? Value { get; set; }

    // ADR 05 §2: the binding half of @bind-Value.
    /// <summary>Gets or sets the callback that receives the new value after a change that was not canceled.</summary>
    /// <value>The callback <c>@bind-Value</c> supplies, invoked after <see cref="OnValueChange"/>.</value>
    [Parameter]
    public EventCallback<string> ValueChanged { get; set; }

    // OTP-API-03
    /// <summary>Gets or sets the initial value, when the field owns its value.</summary>
    /// <value>The code, cleaned before it is shown; the default is <see cref="string.Empty"/>. Read at the first render only.</value>
    [Parameter]
    public string? DefaultValue { get; set; } = string.Empty;

    // OTP-API-04, OTP-EVT-01..05
    /// <summary>Gets or sets the callback invoked when the value is about to change.</summary>
    /// <value>
    /// The callback, which receives the cleaned next value and the change details, whose reason is
    /// <see cref="EventReason.InputChange"/>, <see cref="EventReason.InputClear"/>, <see cref="EventReason.InputPaste"/> or
    /// <see cref="EventReason.Keyboard"/>. Calling <see cref="ChangeEventDetails.Cancel"/> keeps the current value: the
    /// slots show it again and focus stays where it was. The next edit runs once this callback has returned or reached its
    /// first <see langword="await"/>.
    /// </value>
    [Parameter]
    public EventCallback<ValueChangeEventArgs<string>> OnValueChange { get; set; }

    // OTP-API-05, OTP-EVT-07
    /// <summary>Gets or sets the callback invoked when entered text had characters the field does not accept.</summary>
    /// <value>The callback, which receives the text as entered and the details; it runs before <see cref="OnValueChange"/>.</value>
    [Parameter]
    public EventCallback<OtpFieldInvalidEventArgs> OnValueInvalid { get; set; }

    // OTP-API-06, OTP-EVT-08..12
    /// <summary>Gets or sets the callback invoked when typing, pasting or autofill completes the code.</summary>
    /// <value>
    /// The callback, which receives the complete value and the details. It runs after the new value is shown, and also
    /// when a complete code is pasted over the same complete code.
    /// </value>
    [Parameter]
    public EventCallback<OtpFieldCompleteEventArgs> OnValueComplete { get; set; }

    // OTP-API-07, OTP-STA-05
    /// <summary>Gets or sets the characters the field accepts.</summary>
    /// <value>The accepted characters, or <see langword="null"/>, the default, for <see cref="OtpFieldValidationType.Numeric"/>.</value>
    [Parameter]
    public OtpFieldValidationType? ValidationType { get; set; }

    // OTP-API-08
    /// <summary>Gets or sets the function that cleans the value after whitespace and <see cref="ValidationType"/> filtering.</summary>
    /// <value>
    /// The function, or <see langword="null"/>. Its result is filtered by <see cref="ValidationType"/> again and cut to
    /// <see cref="Length"/>. It runs for every value the field cleans, so it should return its input unchanged when called
    /// on its own output.
    /// </value>
    [Parameter]
    public Func<string, string>? NormalizeValue { get; set; }

    // OTP-API-09; ADR 08 Amendments 2026-11-18.
    /// <summary>Gets or sets the virtual keyboard the slots and the hidden input ask for.</summary>
    /// <value>
    /// The keyboard, or <see langword="null"/>, the default, for <see cref="Blazor.InputMode.Numeric"/> with numeric
    /// validation, <see cref="Blazor.InputMode.Text"/> with alphabetic or alphanumeric validation, and none otherwise.
    /// </value>
    [Parameter]
    public InputMode? InputMode { get; set; }

    // OTP-API-10
    /// <summary>Gets or sets a value indicating whether the slots hide the characters they show.</summary>
    /// <value><see langword="true"/> to render the slots as <c>type="password"</c>; the default is <see langword="false"/>.</value>
    [Parameter]
    public bool Mask { get; set; }

    // OTP-API-11
    /// <summary>Gets or sets the <c>autocomplete</c> hint of the first slot and the hidden input.</summary>
    /// <value>The hint; the default is <c>one-time-code</c>. The other slots always render <c>off</c>.</value>
    [Parameter]
    public string? AutoComplete { get; set; } = "one-time-code";

    // OTP-API-12, OTP-EVT-13
    /// <summary>Gets or sets a value indicating whether the field submits its form when the code becomes complete.</summary>
    /// <value><see langword="true"/> to submit right after <see cref="OnValueComplete"/>; the default is <see langword="false"/>.</value>
    [Parameter]
    public bool AutoSubmit { get; set; }

    // OTP-API-13; ADR 08 Amendments 2026-10-22 (the parameter keeps the name `Form`).
    /// <summary>Gets or sets the id of the form that owns the field when it is rendered outside that form.</summary>
    /// <value>The form's id, placed as the <c>form</c> attribute of the hidden input and every slot; or <see langword="null"/>.</value>
    [Parameter]
    public string? Form { get; set; }

    // OTP-API-14
    /// <summary>Gets or sets the name the value is submitted under.</summary>
    /// <value>The name placed on the hidden input, or <see langword="null"/> for none. An enclosing field's name wins.</value>
    [Parameter]
    public string? Name { get; set; }

    // OTP-API-15
    /// <summary>Gets or sets a value indicating whether the field ignores user interaction.</summary>
    /// <value><see langword="true"/> to disable every slot and the hidden input; the default is <see langword="false"/>.</value>
    [Parameter]
    public bool Disabled { get; set; }

    // OTP-API-16
    /// <summary>Gets or sets a value indicating whether the user cannot change the value.</summary>
    /// <value>
    /// <see langword="true"/> to keep the value while the slots stay focusable and navigable and the value submits with its
    /// form; the default is <see langword="false"/>.
    /// </value>
    [Parameter]
    public bool ReadOnly { get; set; }

    // OTP-API-17
    /// <summary>Gets or sets a value indicating whether the field must have a value for its form to submit.</summary>
    /// <value><see langword="true"/> to require a value; the default is <see langword="false"/>.</value>
    [Parameter]
    public bool Required { get; set; }

    // OTP-API-18
    /// <summary>Gets or sets the id of the first slot.</summary>
    /// <value>
    /// The first slot's id, from which the other slots' ids follow (<c>{id}-2</c>, <c>{id}-3</c> and so on); or
    /// <see langword="null"/> for a generated one. It is never rendered on the root's own element.
    /// </value>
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
    public Expression<Func<string>>? ValueExpression { get; set; }

    /// <inheritdoc />
    protected override string DefaultTagName => DefaultTag;

    /// <inheritdoc />
    protected override OtpFieldRootState State => state!;

    /// <inheritdoc />
    protected override StateAttributesMapping<OtpFieldRootState>? StateAttributesMapping => s_mapping;

    /// <inheritdoc />
    protected override bool UsesGeneratedId => RenderFunction is not null;

    // ADR 19 decision 8.
    /// <inheritdoc />
    private protected override bool Validating => context.Validating;

    // OTP-API-18: the labelable control id, the consumer's or the one drawn at first render (ADR 02 decision 5).
    /// <summary>Gets slot 0's id.</summary>
    internal string ControlId => Id ?? controlId!;

    // OTP-API-15: the field's disabled state OR'd with the part's.
    /// <summary>Gets the field's effective disabled state.</summary>
    internal bool EffectiveDisabled => fieldHalf!.Disabled;

    // OTP-API-14
    /// <summary>Gets the effective form name.</summary>
    internal string? EffectiveName => fieldHalf!.Name;

    /// <summary>Gets the field half.</summary>
    internal OtpFieldField Field => fieldHalf!;

    /// <summary>Gets the registry the slots join.</summary>
    internal CompositeListContext Slots => slots!.Context;

    /// <summary>Gets the effective validation type: <see cref="ValidationType"/>, else numeric.</summary>
    internal OtpFieldValidationType EffectiveValidationType => ValidationType ?? OtpFieldValidationType.Numeric;

    /// <summary>Gets the normalized value the field shows.</summary>
    internal string CurrentValue => normalized;

    // OTP-STA-05, OTP-DOM-16: the single-character pattern of the built-in classes; none for `none`.
    /// <summary>Gets the slot pattern, or <see langword="null"/>.</summary>
    internal string? SlotPattern => EffectiveValidationType switch
    {
        OtpFieldValidationType.Numeric => @"\d{1}",
        OtpFieldValidationType.Alpha => "[a-zA-Z]{1}",
        OtpFieldValidationType.Alphanumeric => "[a-zA-Z0-9]{1}",
        _ => null,
    };

    // OTP-API-09, OTP-DOM-10, OTP-DOM-23.
    /// <summary>Gets the effective <c>inputmode</c> literal, or <see langword="null"/>.</summary>
    internal string? InputModeLiteral => InputMode switch
    {
        Blazor.InputMode.None => "none",
        Blazor.InputMode.Text => "text",
        Blazor.InputMode.Tel => "tel",
        Blazor.InputMode.Url => "url",
        Blazor.InputMode.Email => "email",
        Blazor.InputMode.Numeric => "numeric",
        Blazor.InputMode.Decimal => "decimal",
        Blazor.InputMode.Search => "search",
        _ => EffectiveValidationType switch
        {
            OtpFieldValidationType.Numeric => "numeric",
            OtpFieldValidationType.Alpha or OtpFieldValidationType.Alphanumeric => "text",
            _ => null,
        },
    };

    // OTP-I18N-01
    /// <summary>Gets a value indicating whether the reading direction is right to left.</summary>
    internal bool Rtl => DirectionProviderContext.Read(Direction) == TextDirection.Rtl;

    // OTP-FOC-02 (OTPFieldRoot.tsx:146-148): the focused slot while a slot has focus, else the first empty slot, or the last
    // slot when the value is complete.
    /// <summary>Gets the index of the slot in the tab order.</summary>
    internal int ActiveIndex => focused
        ? Math.Min(focusedIndex, Math.Max(Length - 1, 0))
        : Math.Min(normalized.Length, Length - 1);

    // OTP-ARIA-02..04, OTP-ARIA-06: the label the slots inherit, unless the consumer gave the root its own aria-labelledby.
    /// <summary>Gets the <c>aria-labelledby</c> a slot without its own label inherits, or <see langword="null"/>.</summary>
    internal string? InheritedLabel => ConsumerAttribute(AriaLabelledBy) is null ? ResolvedLabel : null;

    // OTP-DOM-08, design point 5 (a): once the module is attached it owns the slots' `value` and `tabindex`.
    /// <summary>Gets a value indicating whether the module owns the slots' <c>value</c> and <c>tabindex</c>.</summary>
    internal bool ModuleOwnsSlots => twin is not null;

    /// <summary>Gets a task that completes once the <c>otp-field</c> module is attached (the browser fixtures' marker).</summary>
    internal Task TwinAttached => attachedSource.Task;

    /// <summary>Gets the id of the slot 0's native label the slot reported, which labels the group without a field label.</summary>
    internal string? LabelFallbackId => labelFallbackId;

    /// <inheritdoc />
    public override Task SetParametersAsync(ParameterView parameters)
    {
        // OTP-STA-01, OTP-EDGE-06: ownership is fixed at the first parameter set (ADR 05 Amendments 2026-10-18).
        value ??= new Controlled<string>("OtpField", "value", Logger);
        value.SetParameters(parameters, nameof(Value), nameof(DefaultValue));
        return base.SetParametersAsync(parameters);
    }

    /// <inheritdoc />
    protected override void OnInitialized()
    {
        base.OnInitialized();

        // OTP-API-18: the control id is drawn in render order (ADR 02 decision 5), whether or not a slot renders.
        controlId = IdGenerator.Next();
        slots = new CompositeListBehavior(JSRuntime, IdGenerator, StateHasChanged);
        fieldHalf = new OtpFieldField(Formless, JSRuntime, fieldChanged, InvokeAsync, DispatchExceptionAsync);
        fieldHalf.Initialize(FieldContext);
    }

    /// <inheritdoc />
    protected override void OnParametersSet()
    {
        fieldHalf!.SetParameters(Name, Disabled, FormScope, CascadedEditContext, ValueExpression);
        bool wasDisabled = state?.Disabled ?? false;

        // A changed state notifies the slots; otherwise they are notified for the parameters they read beside the state.
        if (!UpdateState())
        {
            context.Notify();
        }

        // OTP-FOC-09: a field that becomes disabled releases the focused flag its slot owned.
        if (!wasDisabled && EffectiveDisabled)
        {
            ReleaseFocus();
        }

        if (cascade is null || (!ReferenceEquals(ChildContent, cascade) && !ReferenceEquals(cascadedContent, ChildContent)))
        {
            cascadedContent = ChildContent;
            cascade = context.Cascade(slots!.Context, cascadedContent);
        }

        ChildContent = cascade;
    }

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        WarnAboutLength();
        await slots!.AfterRenderAsync(Enabled, Element, Id ?? GeneratedId);

        // The part can go while the browser answers: what follows would attach a behavior nothing disposes, to no element.
        if (IsDisposed)
        {
            return;
        }

        int version = valueVersion;
        await fieldHalf!.AfterRenderAsync(ControlId, Length > 0 ? hiddenInput : null, normalized, version);
        if (IsDisposed)
        {
            return;
        }

        if (!hiddenValueHandedOver && fieldHalf.TwinAttached.IsCompleted)
        {
            hiddenValueHandedOver = true;
        }

        // A later edit changed the value while the page took this one. Its completion, AutoSubmit and answer follow its own
        // write of the hidden input, which its render makes: a form submitted before that would carry the code without its
        // last digit (the release-readiness work 2026-12-16).
        if (version != valueVersion)
        {
            return;
        }

        await ProcessCommittedValueAsync();
        if (IsDisposed)
        {
            return;
        }

        await SyncTwinAsync();
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            turn?.Rendered();
            ReleaseFocus();
            slots?.Dispose();
            fieldHalf?.Dispose();
            if (twin is not null)
            {
                twin.Edited -= OnEdited;
                twin.SlotFocused -= OnSlotFocused;
                twin.SlotBlurred -= OnSlotBlurred;
                twin.PasteUnreadable -= OnPasteUnreadable;
                twin.EventBehind -= MakeEditsNow;
                fieldHalf!.Autofilled -= OnAutofilled;
                _ = twin.DisposeAsync().AsTask();
                twin = null;
                handle = null;
            }
        }

        base.Dispose(disposing);
    }

    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes)
    {
        turn?.Rendered();
        heldValue = null;
        leftWhileHeld = false;
        slots!.AddAttributes(attributes, Id ?? GeneratedId);
        attributes.Set("role", "group");
    }

    // OTP-ARIA-02..05, OTP-EDGE-13 (OTPFieldRoot.tsx:125-131,384-391): the consumer's aria-labelledby and aria-describedby are
    // consumed: the group carries the consumer's labelledby, else the resolved label; and the consumer's describedby ids then
    // the field's, split on whitespace, each once.
    /// <inheritdoc />
    protected override void FinishAttributes(AttributeList attributes)
    {
        string? labelledBy = ConsumerAttribute(AriaLabelledBy) ?? ResolvedLabel;
        if (labelledBy is null)
        {
            attributes.Remove(AriaLabelledBy);
        }
        else
        {
            attributes.Set(AriaLabelledBy, labelledBy);
        }

        string? describedBy = MergeIds(ConsumerAttribute(AriaDescribedBy), fieldHalf!.InField ? fieldHalf.DescribedBy(null) : null);
        if (describedBy is null)
        {
            attributes.Remove(AriaDescribedBy);
        }
        else
        {
            attributes.Set(AriaDescribedBy, describedBy);
        }
    }

    // OTP-STR-01, OTP-DOM-20..26, OTP-ARIA-11; otp-field/root/OTPFieldRoot.tsx:404-458.
    /// <inheritdoc />
    protected override void BuildAfterElement(RenderTreeBuilder builder)
    {
        if (Length <= 0)
        {
            return;
        }

        // The handover at attach (ADR 04 Amendments 2026-10-18): the value is rendered until the `form` module owns it.
        if (!hiddenValueHandedOver)
        {
            renderedHiddenValue = normalized;
        }

        string? name = EffectiveName;
        string? pattern = EffectiveValidationType switch
        {
            OtpFieldValidationType.Numeric => $@"\d{{{Length}}}",
            OtpFieldValidationType.Alpha => $"[a-zA-Z]{{{Length}}}",
            OtpFieldValidationType.Alphanumeric => $"[a-zA-Z0-9]{{{Length}}}",
            _ => null,
        };
        string length = Length.ToString(CultureInfo.InvariantCulture);
        builder.OpenElement(0, "input");
        builder.AddAttribute(1, "type", "text");
        builder.AddAttribute(2, "id", name is null ? $"{ControlId}-hidden-input" : null);
        builder.AddAttribute(3, "form", Form);
        builder.AddAttribute(4, "name", name);
        builder.AddAttribute(5, "value", renderedHiddenValue);
        builder.AddAttribute(6, "autocomplete", AutoComplete);
        builder.AddAttribute(7, "inputmode", InputModeLiteral);
        builder.AddAttribute(8, "minlength", length);
        builder.AddAttribute(9, "maxlength", length);
        builder.AddAttribute(10, "pattern", pattern);
        builder.AddAttribute(11, "disabled", EffectiveDisabled);
        builder.AddAttribute(12, "readonly", ReadOnly);
        builder.AddAttribute(13, "required", Required);
        builder.AddAttribute(14, "aria-hidden", "true");
        builder.AddAttribute(15, "tabindex", "-1");
        builder.AddAttribute(16, "style", string.IsNullOrEmpty(name) ? VisuallyHidden.Style : VisuallyHidden.InputStyle);
        builder.AddAttribute(17, AriaDescribedBy, fieldHalf!.InField ? fieldHalf.DescribedBy(null) : null);
        builder.AddAttribute(18, "aria-invalid", fieldHalf.HiddenInvalid ? "true" : null);
        builder.AddElementReferenceCapture(19, captureHiddenInput);
        builder.CloseElement();
    }

    // OTP-DOM-07 (OTPFieldRoot.tsx:300-309).
    /// <summary>Gets a slot's id.</summary>
    /// <param name="index">The slot's index.</param>
    /// <returns>The control id for slot 0, else <c>{id}-{index + 1}</c>.</returns>
    internal string SlotId(int index) => index == 0 ? ControlId : $"{ControlId}-{(index + 1).ToString(CultureInfo.InvariantCulture)}";

    /// <summary>Records that a slot mounted or unmounted.</summary>
    /// <param name="mounted"><see langword="true"/> when one mounted; <see langword="false"/> when one left.</param>
    internal void SetSlotMounted(bool mounted) => mountedSlots += mounted ? 1 : -1;

    // OTP-ARIA-04: slot 0's form handle discovers its native label.
    /// <summary>Takes the id of slot 0's native label.</summary>
    /// <param name="labelId">The label's id, or <see langword="null"/> when none is associated.</param>
    internal void SetLabelFallback(string? labelId)
    {
        if (!string.Equals(labelFallbackId, labelId, StringComparison.Ordinal))
        {
            labelFallbackId = labelId;
            Refresh();
        }
    }

    // OTP-FOC-03, OTP-FOC-04, OTP-FOC-07 (OTPFieldRoot.tsx:274-284, OTPFieldInput.tsx:172-179): a focus that no consumer vetoed.
    /// <summary>Applies a slot's focus: the last focused index and the focused flag, owned by the slot.</summary>
    /// <param name="slot">The slot.</param>
    /// <param name="index">The slot's index.</param>
    internal void HandleSlotFocus(object slot, int index)
    {
        if (EffectiveDisabled)
        {
            return;
        }

        focusOwner = slot;
        fieldHalf!.HandleFocus(slot);
        if (index <= normalized.Length)
        {
            focusedIndex = index;
        }

        // OTP-FOC-09: a slot-to-slot move only hands the owner over; the module owns the tab stop, so nothing renders.
        if (!focused)
        {
            focused = true;
            Refresh();
        }
    }

    // OTP-FOC-07, OTP-FRM-09, OTP-FRM-10 (OTPFieldRoot.tsx:286-298): a blur whose related target is outside the root.
    /// <summary>Applies a blur that left the field.</summary>
    /// <param name="slot">The slot that lost focus.</param>
    /// <returns>A task that completes when an onBlur commit has run.</returns>
    internal async Task HandleLeaveAsync(object slot)
    {
        // ADR 05 Amendments 2026-12-03: the reaction to the value edited before focus left runs before the commit.
        fieldHalf!.FlushValueReaction(normalized, valueVersion);
        focused = false;
        focusOwner = null;
        leftWhileHeld = heldValue is not null;
        Refresh();
        await fieldHalf.HandleLeaveAsync(slot, LatestValue).ConfigureAwait(true);
    }

    // OTP-FOC-09 (useSetFieldFocused): the slot that owns the focused flag left or became disabled.
    /// <summary>Releases the focused flag when a slot owns it.</summary>
    /// <param name="slot">The slot that left.</param>
    internal void ReleaseSlot(object slot)
    {
        if (ReferenceEquals(focusOwner, slot))
        {
            ReleaseFocus();
            Refresh();
        }
    }

    /// <summary>Adds a slot to the parts the root's decisions find by index.</summary>
    /// <param name="slot">The slot.</param>
    internal void RegisterSlot(OtpFieldInput slot) => slotParts.Add(slot);

    /// <summary>Removes a slot from the parts the root's decisions find by index.</summary>
    /// <param name="slot">The slot.</param>
    internal void UnregisterSlot(OtpFieldInput slot) => slotParts.Remove(slot);

    /// <summary>Re-renders the root and its slots after a change of the fields a slot renders.</summary>
    internal void Refresh()
    {
        if (!UpdateState())
        {
            context.Notify();
        }

        StateHasChanged();
    }

    // OTPFieldInput.tsx:101-133 (`commitValue`) and :256-303 (the keyboard edits): one edit report, one request.
    /// <summary>Turns an edit the module reported into a request, then echoes its revision.</summary>
    /// <param name="edit">The edit.</param>
    /// <returns>A task that completes when the request and its callbacks have run.</returns>
    internal async Task HandleEditAsync(OtpFieldEditReport edit)
    {
        // A connection that dropped can have taken an edit or its answer, so the module sends the edit again: it is made once
        // and answered every time. The edits run one at a time, so this one's own run has ended.
        if (edit.Revision <= editRevision)
        {
            answersAgain = true;
            StateHasChanged();
            return;
        }

        await SettleAsync(edit.Revision).ConfigureAwait(true);
        if (IsDisposed)
        {
            return;
        }

        string current = LatestValue;
        int index = edit.Follows ? MovedFrom(EditedFocus(), edit.Moves) : edit.Index;
        EventSnapshot @event = edit.Event;
        bool canEdit = !EffectiveDisabled && !ReadOnly && index >= 0;
        editedIndex = index;
        editedValue = null;
        bool ran = false;
        try
        {
            if (canEdit)
            {
                switch (edit.Kind)
                {
                    case "input":
                    case "paste":
                        await CommitTextAsync(current, edit, Math.Min(index, current.Length), edit.Kind == "paste" ? EventReason.InputPaste : EventReason.InputChange).ConfigureAwait(true);
                        break;
                    case "clear":
                        await SetValueAsync(string.Empty, EventReason.Keyboard, @event, 0, edit.Revision).ConfigureAwait(true);
                        break;
                    case "delete":
                        await SetValueAsync(OtpValue.Remove(current, index), EventReason.Keyboard, @event, index, edit.Revision).ConfigureAwait(true);
                        break;
                    case "backspace":
                        // Audit F1. A press can come from a slot past the committed value's end while focus follows the value a round
                        // trip late (a controlled or custom-normalized field); it acts on the end slot, where OTP-FOC-03's redirect
                        // would have put focus. Under variant (ii) the module deleted the character and moved focus already.
                        int at = Math.Min(index, current.Length);
                        int target = Math.Max(0, at - 1);
                        int deleteIndex = at < current.Length ? at : target;
                        string? removed = await SetValueAsync(OtpValue.Remove(current, deleteIndex), EventReason.Keyboard, @event, edit.Advanced ? -1 : target, edit.Revision).ConfigureAwait(true);
                        if (removed is null && edit.Advanced)
                        {
                            RollBack(index);
                        }

                        break;
                }
            }

            ran = true;
        }
        finally
        {
            if (!ran && edit.Advanced)
            {
                RollBack(index);
            }

            // The revision rule: the update that follows echoes the report, so the module applies it (and restores the slots),
            // also when the consumer's callback threw: on WebAssembly the page goes on.
            editRevision = Math.Max(editRevision, edit.Revision);
            if (edit.Open)
            {
                followingEdit = edit.Revision;
            }

            Refresh();
        }
    }

    // Base UI raises onValueComplete, and the consumer can answer it with another value, inside the last digit's own event
    // (OTP-EVT-10); here both wait for the render that shows the code. An edit that comes first lets them go ahead, or the
    // consumer never hears of the code. It also waits for a held back render once focus left the field: the press outside can
    // have changed the value. An edit made before an event the application can have a handler for waits no longer than that event
    // (MakeEditsNow).
    private async Task SettleAsync(int edit)
    {
        if (edit > passedEdit && heldValue is not null && (leftWhileHeld || string.Equals(pendingCompleteValue, heldValue, StringComparison.Ordinal)))
        {
            await turn!.ReachOrGoAheadAsync().ConfigureAwait(true);
        }

        if (!IsDisposed && CompleteLatest() && edit > passedEdit)
        {
            await (turn ??= new RenderTurn(StateHasChanged)).ReachOrGoAheadAsync().ConfigureAwait(true);
        }
    }

    // ADR 04 Amendments 2026-12-25, "the application's event behind edits that wait for a render": Blazor calls the application's handler for a
    // press or a key right after this, and in Base UI every edit before that event, and the completion, have been made by then.
    private void MakeEditsNow()
    {
        passedEdit = receivedEdit;
        turn?.GoAhead();
        CompleteLatest();
        leftWhileHeld |= heldValue is not null;
    }

    // Raises the completion of the value the consumer took, rendered or not.
    private bool CompleteLatest()
    {
        if (pendingCompleteValue is null || (heldValue is null && pendingCompleteVersion >= valueVersion) || TakeCompletion(LatestValue) is not { } details)
        {
            return false;
        }

        ConsumerTasks.Observe(CompleteAsync(LatestValue, details), this);
        return true;
    }

    // The completion queued for a value, if any; one queued for another value is dropped.
    private GenericEventDetails? TakeCompletion(string code)
    {
        GenericEventDetails? details = string.Equals(pendingCompleteValue, code, StringComparison.Ordinal) ? pendingCompleteDetails : null;
        pendingCompleteValue = null;
        pendingCompleteDetails = null;
        return details;
    }

    // The slot focus goes to after the last edit: the one its value moves focus to once the consumer took that value.
    private int EditedFocus() => editedValue is not null && string.Equals(LatestValue, editedValue, StringComparison.Ordinal) ? editedFocusIndex : editedIndex;

    // Focus is not where an edit that follows ran, so its answer moves it there even when no value change did.
    private void FocusFollowingEdit()
    {
        if (followingEdit != 0 && heldValue is null)
        {
            if (focusRequestEdit != followingEdit)
            {
                RequestFocus(EditedFocus(), followingEdit);
            }

            followingEdit = 0;
        }
    }

    // OTPFieldInput.tsx:231-262, then OTP-FOC-03's redirect: where the navigation keys leave focus.
    private int MovedFrom(int index, IReadOnlyList<string>? moves)
    {
        int end = Math.Min(LatestValue.Length, Length - 1);
        foreach (string move in moves ?? [])
        {
            index = Math.Min(end, move switch
            {
                "previous" => Math.Max(0, index - 1),
                "next" => index + 1,
                "first" => 0,
                _ => end,
            });
        }

        return index;
    }

    private void RequestFocus(int index, int edit)
    {
        focusRequest = new OtpFieldFocusRequest(index, (focusRequest?.Revision ?? 0) + 1);
        focusRequestEdit = edit;
    }

    private async Task CommitTextAsync(string current, OtpFieldEditReport edit, int index, EventReason reason)
    {
        (string digits, bool rejected) = OtpValue.NormalizeWithDetails(edit.Raw, Length, EffectiveValidationType, NormalizeValue);
        if (rejected)
        {
            await ConsumerTasks.SynchronousPart(OnValueInvalid.InvokeAsync(new OtpFieldInvalidEventArgs(edit.Raw, new GenericEventDetails(reason, edit.Event))), this).ConfigureAwait(true);
        }

        if (digits.Length == 0)
        {
            // Typed input edits the slot in place: an emptied slot clears; a fully rejected character is restored by the
            // update. An empty or fully rejected paste changes nothing.
            if (reason == EventReason.InputChange && edit.Raw.Length == 0)
            {
                await SetValueAsync(OtpValue.Remove(current, index), EventReason.InputClear, edit.Event, -1, edit.Revision).ConfigureAwait(true);
            }

            return;
        }

        if (edit.Open && edit.Raw.Length == 1 && index < current.Length && current[index] == edit.Raw[0])
        {
            // OTP-KEY-09 (OTPFieldInput.tsx:288-296): the slot's own character again moves focus on; the module, which did not
            // know that slot, reported it as text.
            editedIndex = Math.Min(index + 1, Length - 1);
            return;
        }

        string? committed = await SetValueAsync(
            OtpValue.Replace(current, index, digits, Length, EffectiveValidationType, NormalizeValue),
            reason,
            edit.Event,
            edit.Advanced ? -1 : Math.Min(index + digits.Length, Length - 1),
            edit.Revision).ConfigureAwait(true);
        if (committed is null && edit.Advanced)
        {
            RollBack(edit.Index);
        }
    }

    // Design point 4 (a): the module wrote the slots and moved focus ahead of a request that did not commit, so the update
    // rolls both back (applied even when older than the module's last act), and focus returns to the slot of the edit.
    private void RollBack(int index)
    {
        rollback = true;
        RequestFocus(index, editRevision);
    }

    // OTPFieldRoot.tsx:228-266 `setValue`: Cancel() keeps the value for every reason (OTP-EVT-04; audit F5). The focus and the
    // completion are queued before the commit, whose render may run inside it, and dropped again when it is canceled. `edit`
    // is the revision of the report the queued focus answers. Returns the committed value, or null.
    private async Task<string?> SetValueAsync(string next, EventReason reason, EventSnapshot @event, int focusIndex, int edit)
    {
        string current = LatestValue;
        string value = OtpValue.Normalize(next, Length, EffectiveValidationType, NormalizeValue);
        bool canComplete = reason is EventReason.InputChange or EventReason.InputPaste;
        GenericEventDetails? complete = canComplete && value.Length == Length && (current.Length != Length || reason == EventReason.InputPaste)
            ? new GenericEventDetails(reason, @event)
            : null;
        if (Equality.StrictEquals(value, current))
        {
            if (complete is not null)
            {
                await CompleteAsync(value, complete).ConfigureAwait(true);
            }

            return null;
        }

        ChangeEventDetails details = new(reason, @event);
        string? previousComplete = pendingCompleteValue;
        GenericEventDetails? previousDetails = pendingCompleteDetails;
        int previousCompleteVersion = pendingCompleteVersion;
        if (focusIndex >= 0)
        {
            pendingFocusIndex = focusIndex;
            pendingFocusValue = value;
            pendingFocusVersion = valueVersion;
            pendingFocusEdit = edit;
        }

        if (complete is not null)
        {
            pendingCompleteValue = value;
            pendingCompleteDetails = complete;
            pendingCompleteVersion = valueVersion;
        }
        else if (value.Length != Length)
        {
            pendingCompleteValue = null;
            pendingCompleteDetails = null;
        }

        bool accepted = false;
        try
        {
            accepted = await this.value!.RequestAsync(value, details, OnValueChange, ValueChanged).ConfigureAwait(true);
        }
        finally
        {
            if (!accepted)
            {
                if (focusIndex >= 0 && ReferenceEquals(pendingFocusValue, value))
                {
                    pendingFocusValue = null;
                }

                pendingCompleteValue = previousComplete;
                pendingCompleteDetails = previousDetails;
                pendingCompleteVersion = previousCompleteVersion;
            }
        }

        if (!accepted)
        {
            return null;
        }

        Normalize();
        heldValue = null;
        if (!IsDisposed && !string.Equals(normalized, value, StringComparison.Ordinal))
        {
            // A busy circuit runs the consumer's render after this point (RenderTurn). The next edit is made on the value the
            // consumer took until then, and not held back itself: a submit right behind it finds every digit. A value the
            // consumer refused or changed costs one render of the root.
            Task reached = (turn ??= new RenderTurn(StateHasChanged)).ReachAsync();
            heldValue = reached.IsCompleted ? null : value;
        }

        if (focusIndex >= 0)
        {
            editedValue = value;
            editedFocusIndex = focusIndex;
        }

        return value;
    }

    // OTPFieldRoot.tsx:201-226 (useValueChanged): after a committed value renders, the queued focus and completion run when
    // they were queued for that value. Base UI queues and commits inside one dispatch, so the value change after a queue is
    // always that queue's own; here the render of the previous edit's commit can finish after the next edit queued (on
    // WebAssembly, with an asynchronous OnValueChange; audit F2), so a queue waits for a value change made after it.
    private async Task ProcessCommittedValueAsync()
    {
        if (processedVersion == valueVersion)
        {
            FocusFollowingEdit();
            return;
        }

        processedVersion = valueVersion;
        if (pendingFocusValue is not null && pendingFocusVersion < valueVersion)
        {
            string queued = pendingFocusValue;
            pendingFocusValue = null;
            if (string.Equals(queued, normalized, StringComparison.Ordinal))
            {
                // The module judges a request by the first update that carries it (audit F3), and this render can come from
                // inside the request, before the edit's revision is echoed: the value shown is the edit's own, so the update
                // that carries the request echoes it.
                editRevision = Math.Max(editRevision, pendingFocusEdit);
                RequestFocus(pendingFocusIndex, pendingFocusEdit);
            }
        }

        FocusFollowingEdit();
        if (pendingCompleteValue is not null && pendingCompleteVersion < valueVersion && TakeCompletion(normalized) is { } details)
        {
            await CompleteAsync(normalized, details).ConfigureAwait(true);
        }
    }

    // OTP-EVT-08..15 (OTPFieldRoot.tsx:192-199): the completion, then AutoSubmit's revision (design point 7 (a)). The form goes at
    // once, as in Base UI, whatever the callback still awaits; an edit behind the completion does not wait for it either.
    private async Task CompleteAsync(string completed, GenericEventDetails details)
    {
        await ConsumerTasks.SynchronousPart(OnValueComplete.InvokeAsync(new OtpFieldCompleteEventArgs(completed, details)), this).ConfigureAwait(true);
        if (AutoSubmit)
        {
            submitRevision++;
            submitValue = completed;
            StateHasChanged();
        }
    }

    // OTP-FRM-11..13 (OTPFieldRoot.tsx:409-431): an autofill of the hidden input commits like typing, then focuses the last
    // filled slot.
    // The sweep of 2026-12-02 (ADR 05 Amendments 2026-12-02): a report's failure, the consumer's OnValueChange,
    // OnValueInvalid or Validate among it, reaches the part instead of a discarded task.
    private void OnAutofilled(FormAutofillReport report) => InvokeObserved(() => Enqueue(handleAutofill, report));

    private async Task HandleAutofillAsync(FormAutofillReport report)
    {
        if (report.DefaultPrevented || EffectiveDisabled || ReadOnly)
        {
            return;
        }

        (string next, bool rejected) = OtpValue.NormalizeWithDetails(report.Text, Length, EffectiveValidationType, NormalizeValue);
        if (rejected)
        {
            await ConsumerTasks.SynchronousPart(OnValueInvalid.InvokeAsync(new OtpFieldInvalidEventArgs(report.Text, new GenericEventDetails(EventReason.InputChange, report.Event))), this).ConfigureAwait(true);
        }

        await SetValueAsync(next, EventReason.InputChange, report.Event, next.Length - 1, editRevision).ConfigureAwait(true);
        Refresh();
    }

    private void OnEdited(OtpFieldEditReport edit)
    {
        receivedEdit = Math.Max(receivedEdit, edit.Revision);
        InvokeObserved(() => Enqueue(handleEdit, edit));
    }

    // Audit F2 (SliderRoot.Enqueue is the precedent): edits and autofills run one at a time, in the order they
    // were reported, each after the previous one's request and the synchronous part of its callbacks finished (ADR 05 Amendments
    // 2026-12-01): work a callback awaits would hold the person's next digit. With nothing queued the work starts at once, inside
    // a WebAssembly dispatch too.
    private Task Enqueue<T>(Func<T, Task> work, T item)
    {
        // Only the next edit awaits this one, which .NET then runs inside this one's end (MakeEditsNow). Of several awaiters it
        // runs one there and posts the others, so the edit's failure is observed on the way, not beside it.
        Task previous = edits;
        edits = ConsumerTasks.Observed(previous.IsCompleted ? work(item) : RunAfterAsync(previous, work, item), this);
        return Task.CompletedTask;
    }

    private static async Task RunAfterAsync<T>(Task previous, Func<T, Task> work, T item)
    {
        // The previous edit's exception was dispatched already; this edit runs regardless.
        await previous.ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing | ConfigureAwaitOptions.ContinueOnCapturedContext);
        await work(item).ConfigureAwait(true);
    }

    private void OnSlotFocused(OtpFieldFocusReport report) => _ = InvokeAsync(() => HandleSlotFocus(FindSlot(report.Index) ?? (object)this, report.Index));

    // The blur validates the code the person left, so the edits that wait for a held back render are made first (MakeEditsNow). The
    // page tells C# of a Tab or a press outside ahead of the blur; a phone keyboard's "Done" or a script is a blur alone. It does not
    // go into the edits' line: the next digit would wait for the validator.
    private void OnSlotBlurred(OtpFieldBlurReport report) => InvokeObserved(() =>
    {
        MakeEditsNow();
        return HandleLeaveAsync(focusOwner ?? FindSlot(report.Index) ?? (object)this);
    });

    // OTP-EDGE-05 (OTPFieldInput.tsx:312-321).
    private void OnPasteUnreadable(OtpFieldPasteUnreadableReport report) =>
        _ = InvokeAsync(() => Warn("Iodine: `<OtpFieldInput>` could not read clipboard text during paste handling."));

    private OtpFieldInput? FindSlot(int index)
    {
        foreach (OtpFieldInput slot in slotParts)
        {
            if (slot.Index == index)
            {
                return slot;
            }
        }

        return null;
    }

    private OtpFieldInput? FindSlot(EventSnapshot snapshot)
    {
        string? id = snapshot.Target?.Id;
        foreach (OtpFieldInput slot in slotParts)
        {
            if (string.Equals(SlotId(slot.Index), id, StringComparison.Ordinal))
            {
                return slot;
            }
        }

        return null;
    }

    // Design points 1 and 2 (a): on WebAssembly the slot's consumer handler runs first and may veto; the request then runs
    // inside the dispatch, and its update may reach the module before the handler returns.
    private DecisionPolicy DecideEdit(EventSnapshot snapshot)
    {
        OtpFieldEditReport? edit = twin!.PendingEdit;
        OtpFieldInput? slot = edit is null ? FindSlot(snapshot) : FindSlot(edit.Index);
        if (slot is not null && slot.DecideConsumer(snapshot) != DecisionPolicy.Run)
        {
            return DecisionPolicy.Stop;
        }

        if (edit is not null)
        {
            _ = Enqueue(handleEdit, edit);
        }

        return DecisionPolicy.Run;
    }

    private DecisionPolicy DecideSlot(EventSnapshot snapshot) => FindSlot(snapshot)?.DecideConsumer(snapshot) ?? DecisionPolicy.Run;

    private int PointsMask()
    {
        int mask = 0;
        foreach (OtpFieldInput slot in slotParts)
        {
            mask |= slot.PointsMask();
        }

        return mask;
    }

    private static List<string>? Points(int mask)
    {
        if (mask == 0)
        {
            return null;
        }

        List<string> points = [];
        if ((mask & 1) != 0)
        {
            points.Add(OtpFieldTwin.KeyPoint);
        }

        if ((mask & 2) != 0)
        {
            points.Add(OtpFieldTwin.PressPoint);
        }

        if ((mask & 4) != 0)
        {
            points.Add(OtpFieldTwin.FocusPoint);
        }

        if ((mask & 8) != 0)
        {
            points.Add(OtpFieldTwin.BlurPoint);
        }

        return points;
    }

    private int SentPointsMask()
    {
        int mask = 0;
        if (sentOptions?.Points is { } points)
        {
            foreach (string point in points)
            {
                mask |= point switch
                {
                    OtpFieldTwin.KeyPoint => 1,
                    OtpFieldTwin.PressPoint => 2,
                    OtpFieldTwin.FocusPoint => 4,
                    _ => 8,
                };
            }
        }

        return mask;
    }

    private OtpFieldOptions BuildOptions(int mask)
    {
        int count = Math.Max(mountedSlots, 0);
        string[] ids = new string[count];
        for (int i = 0; i < count; i++)
        {
            ids[i] = SlotId(i);
        }

        return new OtpFieldOptions
        {
            Slots = ids,
            Length = Length,
            Value = normalized,
            Revision = editRevision,
            Rollback = rollback ? true : null,
            ActiveIndex = ActiveIndex,
            Focus = focusRequest,
            Disabled = EffectiveDisabled ? true : null,
            ReadOnly = ReadOnly ? true : null,
            Rtl = Rtl ? true : null,
            Optimistic = Optimistic ? true : null,
            SlotPattern = SlotPattern,
            SubmitRevision = submitRevision,
            SubmitValue = submitValue,
            Form = Form,
            Points = Points(mask),
            DevelopmentChecks = DevelopmentWarnings.IsEnabled ? true : null,
        };
    }

    // Compares before constructing, so an unchanged render allocates no options record (ADR 16 rule 7).
    private bool OptionsChanged(int mask) =>
        sentOptions is not { } sent
        || !ReferenceEquals(sent.Value, normalized)
        || sent.Length != Length
        || sent.Revision != editRevision
        || sent.Rollback is not null || rollback
        || sent.ActiveIndex != ActiveIndex
        || !ReferenceEquals(sent.Focus, focusRequest)
        || (sent.Disabled == true) != EffectiveDisabled
        || (sent.ReadOnly == true) != ReadOnly
        || (sent.Rtl == true) != Rtl
        || (sent.Optimistic == true) != Optimistic
        || !string.Equals(sent.SlotPattern, SlotPattern, StringComparison.Ordinal)
        || sent.SubmitRevision != submitRevision
        || !string.Equals(sent.Form, Form, StringComparison.Ordinal)
        || sent.Slots.Count != Math.Max(mountedSlots, 0)
        || (sent.Slots.Count > 0 && !string.Equals(sent.Slots[0], ControlId, StringComparison.Ordinal))
        || SentPointsMask() != mask;

    // Design point 6 (a): one handle on the root element, attached after the composite list's (the attach order is pinned at
    // L4).
    private async Task SyncTwinAsync()
    {
        if (Element is not { } element)
        {
            return;
        }

        int mask = PointsMask();
        if (handle is not null)
        {
            // A circuit runs the after-render of a batch once the page acknowledges it, which can be after a later edit was handled,
            // while the render that brings that edit's value is still held back (RenderTurn). An answer now would carry the value
            // from before the edit, and the module would put the next digit in the same slot. The held render answers.
            if (heldValue is null && (answersAgain || OptionsChanged(mask)))
            {
                answersAgain = false;
                OtpFieldOptions next = BuildOptions(mask);
                sentOptions = next;
                rollback = false;
                await handle.UpdateAsync(next);
            }

            return;
        }

        if (twin is null)
        {
            twin = new OtpFieldTwin(JSRuntime)
            {
                EditDecider = DecideEdit,
                KeyDecider = DecideSlot,
                PressDecider = DecideSlot,
                FocusDecider = DecideSlot,
                BlurDecider = DecideSlot,
            };
            twin.Edited += OnEdited;
            twin.SlotFocused += OnSlotFocused;
            twin.SlotBlurred += OnSlotBlurred;
            twin.PasteUnreadable += OnPasteUnreadable;
            twin.EventBehind += MakeEditsNow;
            fieldHalf!.Autofilled += OnAutofilled;
        }

        OtpFieldOptions options = BuildOptions(mask);
        sentOptions = options;
        rollback = false;
        handle = await twin.AttachAsync(element, options);
        attachedSource.TrySetResult();
    }

    // OTP-ARIA-05, OTP-EDGE-13 (mergeAriaIds, OTPFieldRoot.tsx:639-642): split on whitespace, first occurrence kept.
    private static string? MergeIds(string? first, string? second)
    {
        if (string.IsNullOrWhiteSpace(first) && string.IsNullOrWhiteSpace(second))
        {
            return null;
        }

        List<string> ids = [];
        foreach (string? source in (ReadOnlySpan<string?>)[first, second])
        {
            if (source is null)
            {
                continue;
            }

            foreach (string id in source.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
            {
                if (!ids.Contains(id))
                {
                    ids.Add(id);
                }
            }
        }

        return ids.Count > 0 ? string.Join(' ', ids) : null;
    }

    private string? ConsumerAttribute(string name) =>
        AdditionalAttributes is not null && AdditionalAttributes.TryGetValue(name, out object? supplied) && supplied is string text ? text : null;

    private void ReleaseFocus()
    {
        if (focusOwner is { } owner)
        {
            fieldHalf?.ReleaseFocus(owner);
        }

        focusOwner = null;
        focused = false;
    }

    // OTP-EDGE-02, OTP-EDGE-03 (useOTPFieldRootDevWarnings, OTPFieldRoot.tsx:649-676), after paint.
    private void WarnAboutLength()
    {
        if (!DevelopmentWarnings.IsEnabled)
        {
            return;
        }

        if (Length <= 0)
        {
            Warn($"Iodine: `<OtpFieldRoot>` `Length` must be a positive integer. Received `Length={Length.ToString(CultureInfo.InvariantCulture)}`.");
            return;
        }

        if (mountedSlots == 0 || mountedSlots == Length)
        {
            return;
        }

        string count = mountedSlots.ToString(CultureInfo.InvariantCulture);
        Warn(
            $"Iodine: `<OtpFieldRoot>` `Length` must match the number of rendered `<OtpFieldInput />` parts. Received `Length={Length.ToString(CultureInfo.InvariantCulture)}` but rendered {count} input{(mountedSlots == 1 ? string.Empty : "s")}.");
    }

    // OTP-EDGE-02, OTP-EDGE-03: once per message text per session (UTL-EDGE-11/12; the scoped log, granted by the
    // orchestrator 2026-11-19).
    private void Warn(string message) => DevelopmentLog.Report(Logger, message);

    // Returns whether the state changed; a new record is made only then (ADR 16 rule 7), and the slots are told first, so they
    // render in the same batch as the root.
    private bool UpdateState()
    {
        Normalize();
        FieldStateSnapshot snapshot = fieldHalf!.Snapshot;
        bool disabled = snapshot.Disabled;

        // ADR 19 decision 8: the slots render from the notification either way (Refresh).
        context.Validating = snapshot.Validating;
        bool filled = normalized.Length > 0;
        bool complete = normalized.Length == Length;
        if (state is { } previous
            && ReferenceEquals(previous.Value, normalized)
            && previous.Length == Length
            && previous.Disabled == disabled
            && previous.Touched == snapshot.Touched
            && previous.Dirty == snapshot.Dirty
            && previous.Valid == snapshot.Valid
            && previous.Filled == filled
            && previous.Focused == focused
            && previous.Complete == complete
            && previous.ReadOnly == ReadOnly
            && previous.Required == Required)
        {
            return false;
        }

        state = new OtpFieldRootState(normalized, Length, disabled, snapshot.Touched, snapshot.Dirty, snapshot.Valid, filled, focused, complete, ReadOnly, Required);
        context.SetState(state);
        return true;
    }

    // OTP-STA-06, OTP-EDGE-14: the shown value is re-derived only when what it derives from changed, without callbacks.
    private void Normalize()
    {
        string raw = value!.Value ?? string.Empty;
        OtpFieldValidationType type = EffectiveValidationType;
        if (ReferenceEquals(raw, normalizedFrom) && Length == normalizedLength && type == normalizedType && ReferenceEquals(NormalizeValue, normalizedWith))
        {
            return;
        }

        normalizedFrom = raw;
        normalizedLength = Length;
        normalizedType = type;
        normalizedWith = NormalizeValue;
        string next = OtpValue.Normalize(raw, Length, type, NormalizeValue);
        if (!string.Equals(next, normalized, StringComparison.Ordinal) || valueVersion == 0)
        {
            normalized = next;
            if (valueVersion == 0 || !string.Equals(versionedValue, next, StringComparison.Ordinal))
            {
                valueVersion++;
                versionedValue = next;
            }
        }
    }
}
