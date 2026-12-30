using System.Globalization;
using System.Linq.Expressions;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Forms;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// AUT-API-02 (autocomplete/root/AutocompleteRoot.tsx:181-196): the `mode` prop, beside its first consumer (M5 track 11's
// dated ADR 08 §3 line). It is the engine's ARIA autoComplete mode (AUT-STR-03).
/// <summary>Specifies how an autocomplete filters its list and whether the highlighted item completes the text.</summary>
public enum AutocompleteMode
{
    /// <summary>The list is filtered by the text; the text does not follow the highlighted item.</summary>
    List,

    /// <summary>The list is filtered by the text, which shows the highlighted item's text while it is highlighted.</summary>
    Both,

    /// <summary>The list is not filtered; the text shows the highlighted item's text while it is highlighted.</summary>
    Inline,

    /// <summary>The list is not filtered, and the text does not follow the highlighted item.</summary>
    None,
}

// Base UI's Autocomplete.Root (autocomplete/root/AutocompleteRoot.tsx; AUT §3.1): its own part over ComboboxRootBehavior, the
// engine in None mode (AUT-STR-03; decision 12, ADR 08 Amendments 2026-11-03 (3)). The text is the value (AUT-API-01..03):
// Value/ValueChanged/DefaultValue/OnValueChange/ValueExpression, controlled iff Value is supplied at the first parameter set.
// The engine inputs are rebuilt at every set, so a Mode change applies at run time. Not accepted (autocomplete.md:198):
// Multiple, the Values triple, the InputValue triple, ItemToStringLabel, IsItemEqualToValue, AutoComplete. It renders no
// element (AUT-STR-03); the actions are @ref methods (ADR 08 Amendments 2026-10-27).
/// <summary>
/// Groups all parts of an autocomplete and owns its text and its open state. It renders no element of its own, only its
/// parts and, when the input is inside the popup, the hidden input that carries the text to a form.
/// </summary>
/// <typeparam name="TValue">The type of the items; inferred from <see cref="Items"/> or the items' values.</typeparam>
/// <remarks>
/// The text is the value: <c>@bind-Value</c> on a <see cref="string"/> field, or <see cref="Value"/>/<see cref="DefaultValue"/>
/// with <see cref="OnValueChange"/>. Items are suggestions; choosing one fills the text with its label.
/// </remarks>
[CascadingTypeParameter(nameof(TValue))]
public sealed class AutocompleteRoot<TValue> : ComponentBase, IAsyncDisposable, IConsumerTaskOwner
{
    // AUT-STR-03, STA-09 (design point 1 (i) of M5 track 11, settled by the orchestrator 2026-11-12): the root owns its text and
    // gives the engine the displayed text as InputText at every set, so the engine reads no input parameter names.
    private static readonly ComboboxValueNames s_names = new(null, null, null, null, null, null);

    // AUT-STA-07 (AutocompleteRoot.tsx:76-80): the static modes and a null filter show every item.
    private static readonly Func<TValue, string, Func<TValue, string>?, bool> s_every = static (_, _, _) => true;

    private readonly ComboboxRootInputs<TValue> inputs = new() { SelectionMode = ComboboxSelectionMode.None };

    // The value handler, with no receiver: a write renders the parts that read the text, not the root.
    private readonly EventCallback<ValueChangeEventArgs<string>> textChanged;

    private ComboboxRootBehavior<TValue>? behavior;

    private Controlled<string>? text;

    // The DefaultValue of the first parameter set, which every later set passes on (the Autocomplete audit's F12).
    private string? initialDefaultValue;

    // AUT-STA-04, 05: the inline completion's text, "" while none is shown.
    private string overlay = string.Empty;

    // Counts what decides the shown text: a text, a value the application set, a highlight that labels. A label that waited for the
    // application's OnItemHighlighted is written only while its highlight is the last of them.
    private int shownChange;

    private string? lastControlledValue;

    // AUT-STA-06 (b), (c): a reset is pending until the root's after-render, Base UI's after-paint effect; the engine's
    // reconciliation in that after-render re-sends a highlight with reason none that must not complete again.
    private bool overlayResetPending;

    private Func<TValue?, HighlightEventDetails, Task>? highlighted;

    private Action? giveText;

    private bool filterSupplied;

    private bool cultureSeeded;

    private bool disposed;

    /// <summary>Initializes a new instance of the <see cref="AutocompleteRoot{TValue}"/> class.</summary>
    public AutocompleteRoot()
    {
        textChanged = new EventCallback<ValueChangeEventArgs<string>>(null, (Func<ValueChangeEventArgs<string>, Task>)HandleTextChangeAsync);
    }

    [Inject]
    private PartIdGenerator IdGenerator { get; set; } = null!;

    // The audit's AUT F10 (2026-12-01): the browser's culture, which the default filter uses while Culture is not set.
    [Inject]
    private BrowserCulture BrowserCulture { get; set; } = null!;

    [Inject]
    private ILogger<AutocompleteRoot<TValue>> Logger { get; set; } = null!;

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    // Created at the first parameter set, once the services are injected.
    private ComboboxRootBehavior<TValue> Behavior => behavior ?? throw new InvalidOperationException("Iodine: `AutocompleteRoot` is used before its first parameter set.");

    // AUT-STA-04 (AutocompleteRoot.tsx:50-74): the completion while one is shown, else the committed text.
    private bool InlineEnabled => Mode is AutocompleteMode.Both or AutocompleteMode.Inline && !ReadOnly;

    private string DisplayedText => InlineEnabled && overlay.Length != 0 ? overlay : text!.Value;

    [CascadingParameter]
    private IFloatingNodeContext? FloatingParent { get; set; }

    [CascadingParameter]
    private FieldRootContext? Field { get; set; }

    [CascadingParameter]
    private EditContext? EditContext { get; set; }

    [CascadingParameter]
    private IFormScope? FormScope { get; set; }

    [CascadingParameter]
    private DirectionProviderContext? Direction { get; set; }

    // AUT-API-01, EDGE-01, EDGE-02
    /// <summary>Gets or sets the text; supplying it makes the autocomplete controlled, and <see langword="null"/> reads as an empty text.</summary>
    [Parameter]
    public string? Value { get; set; }

    /// <summary>Gets or sets the callback that receives the new text, for <c>@bind-Value</c>.</summary>
    [Parameter]
    public EventCallback<string> ValueChanged { get; set; }

    /// <summary>Gets or sets the initial text of an uncontrolled autocomplete.</summary>
    [Parameter]
    public string? DefaultValue { get; set; }

    // AUT-API-03, EVT-02
    /// <summary>Gets or sets the callback invoked when the text changes, with the new text and its details.</summary>
    [Parameter]
    public EventCallback<ValueChangeEventArgs<string>> OnValueChange { get; set; }

    /// <summary>Gets or sets the expression that identifies the bound text, for an enclosing <c>EditForm</c>'s validation.</summary>
    [Parameter]
    public Expression<Func<string>>? ValueExpression { get; set; }

    // AUT-API-02
    /// <summary>Gets or sets how the list is filtered and whether the highlighted item completes the text.</summary>
    /// <value>The default is <see cref="AutocompleteMode.List"/>.</value>
    [Parameter]
    public AutocompleteMode Mode { get; set; }

    // AUT-API-05, STA-11, STA-12 (design point 4: track 12's AutoHighlightValue)
    /// <summary>Gets or sets whether the first matching item is highlighted: <see langword="true"/> after the user types, <see cref="AutoHighlightValue.Always"/> whenever the list has items.</summary>
    /// <value><see langword="null"/>, the default, or <see langword="false"/> for no automatic highlight.</value>
    [Parameter]
    public AutoHighlightValue? AutoHighlight { get; set; }

    // AUT-API-04
    /// <summary>Gets or sets a value indicating whether the highlight is kept when the pointer leaves the list.</summary>
    [Parameter]
    public bool KeepHighlight { get; set; }

    /// <summary>Gets or sets a value indicating whether moving the pointer over an item highlights it.</summary>
    /// <value>The default is <see langword="true"/>.</value>
    [Parameter]
    public bool HighlightItemOnHover { get; set; } = true;

    // AUT-API-06
    /// <summary>Gets or sets a value indicating whether a click on the input opens the popup.</summary>
    /// <value>The default is <see langword="false"/>.</value>
    [Parameter]
    public bool OpenOnInputClick { get; set; }

    // AUT-API-08
    /// <summary>Gets or sets the converter from an item to its text, which fills the input and is filtered.</summary>
    /// <value><see langword="null"/>, the default, for the item's invariant text.</value>
    [Parameter]
    public Func<TValue, string>? ItemToStringValue { get; set; }

    // AUT-API-11
    /// <summary>Gets or sets the suggestions the list renders and filters.</summary>
    [Parameter]
    public IReadOnlyList<TValue>? Items { get; set; }

    /// <summary>Gets or sets the suggestions in groups.</summary>
    [Parameter]
    public IReadOnlyList<ComboboxItemGroup<TValue>>? ItemGroups { get; set; }

    /// <summary>Gets or sets suggestions filtered by the consumer, which the list renders in place of its own filtering.</summary>
    [Parameter]
    public IReadOnlyList<TValue>? FilteredItems { get; set; }

    /// <summary>Gets or sets grouped suggestions filtered by the consumer.</summary>
    [Parameter]
    public IReadOnlyList<ComboboxItemGroup<TValue>>? FilteredItemGroups { get; set; }

    // AUT-API-09
    /// <summary>Gets or sets the filter that decides which items match the text: the item, the query and <see cref="ItemToStringValue"/>.</summary>
    /// <value>
    /// Leave it unset for the default, which matches the text anywhere in an item's text, ignoring case, marks,
    /// punctuation, kana type and width under the search collation of <see cref="Culture"/>. Set it to
    /// <see langword="null"/> to show every item. The
    /// <see cref="AutocompleteMode.Inline"/> and <see cref="AutocompleteMode.None"/> modes never filter.
    /// </value>
    [Parameter]
    public Func<TValue, string, Func<TValue, string>?, bool>? Filter { get; set; }

    // AUT-API-10; the audit's AUT F10 (2026-12-01; ADR 01's row "UTL-I18N-08 (the browser's locale as the default culture)")
    /// <summary>Gets or sets the culture of the default filter.</summary>
    /// <value>
    /// <see langword="null"/>, the default, for the culture of the browser's default locale, which the library reads once
    /// per circuit or WebAssembly application after the first interactive render. Until then, and where the runtime has no
    /// data for that locale, the filter uses <see cref="CultureInfo.CurrentCulture"/>, which on Blazor Server is the
    /// circuit's culture; the list is filtered again when the browser's culture arrives, and the typed text is kept.
    /// On Blazor Server, an app that chooses its language itself (a culture cookie or a language picker) sets it, for
    /// example to <see cref="CultureInfo.CurrentUICulture"/>, to keep filtering in the app's UI culture.
    /// </value>
    [Parameter]
    public CultureInfo? Culture { get; set; }

    /// <summary>Gets or sets the most items the list renders from <see cref="Items"/>.</summary>
    /// <value>The default is <c>-1</c>, which keeps all.</value>
    [Parameter]
    public int Limit { get; set; } = -1;

    // AUT-API-12
    /// <summary>Gets or sets a value indicating whether choosing an item submits the form that owns the autocomplete.</summary>
    [Parameter]
    public bool SubmitOnItemClick { get; set; }

    // AUT-API-15
    /// <summary>Gets or sets the callback invoked when the highlighted item changes, before the text follows it.</summary>
    [Parameter]
    public EventCallback<AutocompleteItemHighlightedEventArgs<TValue>> OnItemHighlighted { get; set; }

    /// <summary>Gets or sets a value indicating whether the popup is open; supplying it makes the open state controlled.</summary>
    [Parameter]
    public bool Open { get; set; }

    /// <summary>Gets or sets the callback that receives the new open state, for <c>@bind-Open</c>.</summary>
    [Parameter]
    public EventCallback<bool> OpenChanged { get; set; }

    /// <summary>Gets or sets a value indicating whether the popup is initially open.</summary>
    [Parameter]
    public bool DefaultOpen { get; set; }

    /// <summary>Gets or sets the callback invoked when the popup opens or closes, with its details.</summary>
    [Parameter]
    public EventCallback<ValueChangeEventArgs<bool>> OnOpenChange { get; set; }

    /// <summary>Gets or sets the callback invoked when the popup's open or close animation completes.</summary>
    [Parameter]
    public EventCallback<bool> OnOpenChangeComplete { get; set; }

    /// <summary>Gets or sets a value indicating whether keyboard navigation wraps from the last item to the first.</summary>
    /// <value>The default is <see langword="true"/>.</value>
    [Parameter]
    public bool LoopFocus { get; set; } = true;

    /// <summary>Gets or sets a value indicating whether the items are laid out in rows navigated in two dimensions.</summary>
    [Parameter]
    public bool Grid { get; set; }

    /// <summary>Gets or sets a value indicating whether the list renders only a window of its items.</summary>
    [Parameter]
    public bool Virtualized { get; set; }

    // AUT-API-16
    /// <summary>Gets or sets a value indicating whether the list is rendered inline, without the popup; set <see cref="Open"/> with it.</summary>
    [Parameter]
    public bool Inline { get; set; }

    /// <summary>Gets or sets a value indicating whether the popup is modal.</summary>
    [Parameter]
    public bool Modal { get; set; }

    /// <summary>Gets or sets the name of the text's form field; an enclosing field's name wins.</summary>
    [Parameter]
    public string? Name { get; set; }

    /// <summary>Gets or sets the id of the form that owns the text when the autocomplete is outside it.</summary>
    [Parameter]
    public string? Form { get; set; }

    /// <summary>Gets or sets the id of the autocomplete's control.</summary>
    [Parameter]
    public string? Id { get; set; }

    /// <summary>Gets or sets a value indicating whether a text is required to submit the form.</summary>
    [Parameter]
    public bool Required { get; set; }

    // AUT-API-17
    /// <summary>Gets or sets a value indicating whether the text cannot be changed; the list can still be browsed.</summary>
    [Parameter]
    public bool ReadOnly { get; set; }

    /// <summary>Gets or sets a value indicating whether the autocomplete is disabled.</summary>
    [Parameter]
    public bool Disabled { get; set; }

    /// <summary>Gets or sets the autocomplete's parts.</summary>
    [Parameter]
    public RenderFragment? ChildContent { get; set; }

    /// <inheritdoc />
    ILogger? IConsumerTaskOwner.ConsumerFailureLogger => Logger;

    // For the fixtures: completes once the session handle is attached.
    internal Task SessionAttached => behavior?.SessionAttached ?? Task.CompletedTask;

    // For the tests and fixtures.
    internal ComboboxStore<TValue> Store => Behavior.Store;

    /// <inheritdoc />
    public override Task SetParametersAsync(ParameterView parameters)
    {
        behavior ??= new ComboboxRootBehavior<TValue>("Autocomplete", JSRuntime, StateHasChanged, InvokeAsync, DispatchExceptionAsync);
        behavior.SetParameters(parameters, s_names, IdGenerator, Logger);

        // AUT-API-01, EDGE-01, EDGE-02: controlled iff Value is supplied at the first set, a controlled null read as "", and a
        // later switch warned.
        text ??= new Controlled<string>("Autocomplete", "value", Logger, this);
        bool valueSupplied = parameters.TryGetValue(nameof(Value), out string? value);
        parameters.TryGetValue(nameof(DefaultValue), out string? defaultValue);

        // AutocompleteRoot.tsx keeps its text in `React.useState(defaultValue)`, which reads the default once and never warns
        // about a later one (the Autocomplete audit's F12, 2026-12-01): every set passes the first default.
        initialDefaultValue ??= defaultValue ?? string.Empty;
        text.Update(valueSupplied, value ?? string.Empty, true, initialDefaultValue);
        filterSupplied = parameters.TryGetValue<Func<TValue, string, Func<TValue, string>?, bool>?>(nameof(Filter), out _);
        return base.SetParametersAsync(parameters);
    }

    // AUT-STA-06 (b), (c) (AutocompleteRoot.tsx:60-64): a controlled value that changed, or a completion no longer enabled,
    // drops the completion in the set that brings the change, where Base UI resets it after paint (a dated note).
    /// <inheritdoc />
    protected override void OnParametersSet()
    {
        if (!InlineEnabled || (text!.IsControlled && !string.Equals(lastControlledValue, text.Value, StringComparison.Ordinal)))
        {
            shownChange++;
            overlay = string.Empty;
            overlayResetPending = true;
        }

        lastControlledValue = text!.IsControlled ? text.Value : null;

        // AUT-FRM-02, EDGE-03 (design point 8 (a)): the prerendered hidden input is nameless.
        Behavior.Interactive = RendererInfo.IsInteractive;
        ApplyEngine();
    }

    /// <inheritdoc />
    protected override void BuildRenderTree(RenderTreeBuilder builder) => Behavior.BuildRenderTree(builder);

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        // The audit's AUT F10: the browser's culture, read from the first interactive after-render, which a prerender never
        // runs; the default filter filters again under it, and the text stays.
        if (firstRender)
        {
            _ = ObserveAsync(BrowserCulture.ApplyWhenReportedAsync(JSRuntime, InvokeAsync, culture =>
            {
                if (!disposed)
                {
                    Behavior.Store.SetDefaultCulture(culture);
                }
            }));
        }

        await Behavior.OnAfterRenderAsync();
        overlayResetPending = false;
    }

    /// <inheritdoc />
    public ValueTask DisposeAsync()
    {
        disposed = true;
        return behavior?.DisposeAsync() ?? ValueTask.CompletedTask;
    }

    // ADR 05 Amendments 2026-12-01 (re-review item 1): this component owns its value state's requests.
    /// <inheritdoc />
    Task IConsumerTaskOwner.DispatchConsumerFailureAsync(Exception exception) => DispatchExceptionAsync(exception);

    // AUT-API-05: actionsRef.close().
    /// <summary>Closes the popup, with the reason <see cref="EventReason.ImperativeAction"/>.</summary>
    /// <returns>A task that completes when the close request has run.</returns>
    public Task CloseAsync() => Behavior.CloseAsync();

    // AUT-API-05: actionsRef.unmount().
    /// <summary>
    /// Removes the popup at once, ending its close animation or a close kept mounted by
    /// <see cref="OpenChangeEventDetails.PreventUnmountOnClose"/>. While the popup is open it does nothing until it closes.
    /// </summary>
    public void Unmount()
    {
        Task unmounting = Behavior.UnmountAsync();
        if (!unmounting.IsCompleted)
        {
            _ = ObserveAsync(unmounting);
        }
    }

    // ADR 05 Amendments 2026-12-30: the renderer refuses a root it no longer has, in tasks nothing awaits.
    /// <summary>Hands a failure to the root's error boundary or the renderer, or logs it once the root is gone.</summary>
    /// <param name="exception">The failure.</param>
    /// <returns>A task that completes when the failure was dispatched or logged.</returns>
    private new Task DispatchExceptionAsync(Exception exception) => ConsumerTasks.DispatchOrLogAsync(base.DispatchExceptionAsync, exception, Logger);

    // AUT-STR-03 (AutocompleteRoot.tsx:107-125): the engine inputs, rebuilt at every set and after a write the root stores.
    private void ApplyEngine()
    {
        bool staticItems = Mode is AutocompleteMode.Inline or AutocompleteMode.None;
        inputs.AriaAutoComplete = Mode switch
        {
            AutocompleteMode.Both => ComboboxAriaAutoComplete.Both,
            AutocompleteMode.Inline => ComboboxAriaAutoComplete.Inline,
            AutocompleteMode.None => ComboboxAriaAutoComplete.None,
            _ => ComboboxAriaAutoComplete.List,
        };
        inputs.FillInputOnItemPress = true;
        inputs.SubmitOnItemClick = SubmitOnItemClick;
        inputs.KeepHighlight = KeepHighlight;
        inputs.AutoHighlight = AutoHighlight is not { } autoHighlight ? ComboboxAutoHighlightMode.Off
            : autoHighlight.IsAlways ? ComboboxAutoHighlightMode.Always
            : autoHighlight.IsEnabled ? ComboboxAutoHighlightMode.InputChange
            : ComboboxAutoHighlightMode.Off;
        inputs.DefaultOpen = DefaultOpen;
        inputs.OnOpenChange = OnOpenChange;
        inputs.OpenChanged = OpenChanged;
        inputs.OnOpenChangeComplete = OnOpenChangeComplete;
        inputs.InputText = DisplayedText;

        // A typed text drops the completion, which the engine still has where no parameters follow.
        inputs.GiveInputText = InlineEnabled ? giveText ??= ApplyEngine : null;
        inputs.FilterQuery = Mode == AutocompleteMode.Both ? text!.Value.Trim() : null;
        inputs.DefaultInputValue = DefaultValue;
        inputs.OnInputValueChange = textChanged;
        inputs.InputValueExpression = ValueExpression;
        inputs.Items = Items;
        inputs.ItemGroups = ItemGroups;
        inputs.FilteredItems = FilteredItems;
        inputs.FilteredItemGroups = FilteredItemGroups;
        bool every = staticItems || (filterSupplied && Filter is null);
        inputs.Filter = every ? s_every : Filter;
        inputs.FilterSupplied = every || filterSupplied;
        inputs.Culture = Culture;
        inputs.Limit = Limit;
        inputs.HighlightItemOnHover = HighlightItemOnHover;
        inputs.LoopFocus = LoopFocus;
        inputs.OpenOnInputClick = OpenOnInputClick;
        inputs.Grid = Grid;
        inputs.Virtualized = Virtualized;
        inputs.Inline = Inline;
        inputs.Modal = Modal;
        inputs.Required = Required;
        inputs.ReadOnly = ReadOnly;
        inputs.Disabled = Disabled;
        inputs.Name = Field?.Name ?? Name;
        inputs.Form = Form;
        inputs.Id = Id;
        inputs.ItemToStringLabel = ItemToStringValue;
        inputs.ItemHighlighted = OnItemHighlighted.HasDelegate || InlineEnabled ? highlighted ??= HandleHighlightedAsync : null;
        inputs.HighlightFillsInput = InlineEnabled;
        inputs.ChildContent = ChildContent;
        if (!cultureSeeded)
        {
            cultureSeeded = true;
            Behavior.Store.SetDefaultCulture(BrowserCulture.Reported);
        }

        Behavior.ApplyParameters(inputs, FloatingParent, Field, FormScope, EditContext, Direction?.Direction == TextDirection.Rtl);
        if (!inputs.FilterSupplied)
        {
            BrowserCulture.ReportDegradedFilter(Logger, Culture ?? BrowserCulture.Current);
        }
    }

    // AUT-EVT-02, STA-06 (a) (AutocompleteRoot.tsx:82-88; design point 3 (a), settled by the orchestrator 2026-11-12): every
    // write drops the completion and stores an uncontrolled text before OnValueChange runs; Cancel() skips only the engine's
    // follow-ups. An uncontrolled text, or a controlled one no consumer callback will render, reaches the engine at once.
    private async Task HandleTextChangeAsync(ValueChangeEventArgs<string> args)
    {
        shownChange++;
        overlay = string.Empty;
        overlayResetPending = false;
        text!.SetValueIfUncontrolled(args.Value);
        if (!text.IsControlled)
        {
            ApplyEngine();
        }

        // ADR 05 Amendments 2026-12-01: up to the synchronous part of each. The first await of a handler renders the page, whose text
        // has to be the typed one by then.
        await ConsumerTasks.SynchronousPart(OnValueChange.InvokeAsync(args), this);
        if (ValueChanged.HasDelegate)
        {
            Store.ExpectInputAnswer();
        }

        await ConsumerTasks.SynchronousPart(ValueChanged.InvokeAsync(args.Value), this);
        if (text.IsControlled && !OnValueChange.HasDelegate && !ValueChanged.HasDelegate)
        {
            ApplyEngine();
        }
    }

    // AUT-STA-05, STA-06 (d), API-15 (AutocompleteRoot.tsx:90-105; decision 11 (a), chosen by the user 2026-11-03): the
    // consumer's callback first; then a highlight with a reason other than pointer shows the highlighted item's text while
    // the completion is enabled, or the committed text again. The value is the engine's, by its index (UTL-I18N-13).
    private async Task HandleHighlightedAsync(TValue? value, HighlightEventDetails details)
    {
        bool labels = details.Reason != EventReason.Pointer;
        int change = labels ? ++shownChange : shownChange;
        if (OnItemHighlighted.HasDelegate)
        {
            await BeforeLabel(OnItemHighlighted.InvokeAsync(new AutocompleteItemHighlightedEventArgs<TValue>(value, details)));
        }

        // AUT-STA-06 (b), (c) (design point 10 of M5 track 11): the reconciliation the reset's own render causes does not
        // complete again, as Base UI's reset effect runs after the engine's layout effect.
        if (!labels || change != shownChange || (overlayResetPending && details.Reason == EventReason.None))
        {
            return;
        }

        string next = InlineEnabled && details.Index >= 0 && !ValueNull.IsNull(value) ? ValueLabels.StringifyAsLabel(value!, ItemToStringValue) : string.Empty;
        if (!string.Equals(next, overlay, StringComparison.Ordinal))
        {
            overlay = next;
            ApplyEngine();
        }
    }

    // The label follows the whole handler, and the input sends the highlighted index with it (ADR 04 Amendments 2026-12-21, "the keys behind
    // an arrow's label"). Where no label comes, nothing waits for the handler's rest (ADR 05 Amendments 2026-12-01).
    private Task BeforeLabel(Task handler) => InlineEnabled ? handler : ConsumerTasks.SynchronousPart(handler, this);

    private async Task ObserveAsync(Task task)
    {
        try
        {
            await task;
        }
        catch (Exception exception) when (!task.IsCanceled)
        {
            await DispatchExceptionAsync(exception);
        }
    }
}
