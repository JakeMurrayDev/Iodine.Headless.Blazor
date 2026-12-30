using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// MNU §3.22 state object (filter-dropdown/input/FilterDropdownInput.tsx:55-57,141-147; MNU-STA-22). Highlighted depends on
// focus-visible and keyboard modality, both known only when the event happens: the menu-filter module writes
// data-highlighted and C# mirrors it (M5 track 12's design point 5 (a), settled by the orchestrator 2026-11-11).
/// <summary>Represents the state of a menu's filter input, which the part exposes as data attributes and passes to its class and style functions.</summary>
/// <param name="Highlighted">
/// A value indicating whether the input shows its focus ring, cleared while keyboard navigation highlights an item; its
/// <c>data-highlighted</c> attribute is written by the browser-side behavior.
/// </param>
[PartState]
public sealed partial record MenuInputState([property: MirroredField] bool Highlighted);

// menu/input/MenuInputDataAttributes.ts (MNU-DOM-21).
/// <summary>Provides the names of the data attributes a menu's filter input renders.</summary>
public static class MenuInputDataAttributes
{
    /// <summary>Represents the attribute present while the input shows its focus ring: <c>data-highlighted</c>.</summary>
    public const string Highlighted = "data-highlighted";
}

// Base UI's Menu.Input (menu/input/MenuInput.tsx, filter-dropdown/input/FilterDropdownInput.tsx); the contract is
// docs/components/menu.md §3.22 (MNU-STR-15, API-59, DOM-21, ARIA-14, STA-22, EVT-16, EVT-19, KEY-31, A11Y-02). value and
// aria-activedescendant are the browser-side behavior's after attach (the Input/Field.Control precedent of ADR 04
// Amendments 2026-10-22; ADR 04 :504).
/// <summary>
/// Represents the text input that filters a menu's items, Base UI's <c>Menu.Input</c>, rendered as an <c>input</c> with
/// the <c>searchbox</c> role.
/// </summary>
/// <remarks>It must be placed in a menu wrapped in <see cref="MenuFilterProvider"/>.</remarks>
public sealed partial class MenuInput : PartBase<MenuInputState>
{
    private readonly EventCallback onKeyDown;
    private CompositeRootBehavior? reference;
    private MenuInputState state = new(false);
    private MenuFilterRootContext? filter;
    private MenuFilterModuleAttachment? module;
    private MenuSubscription? subscription;
    private MenuSelection<bool>? open;
    private MenuSelection<bool>? keyboardOpen;
    private RenderTurn? turn;
    private Task filtered = Task.CompletedTask;
    private IDisposable? filterSubscription;
    private IDisposable? inputRegistration;
    private string frozenValue = "";
    private int inputAck;
    private int requestedEdit;

    /// <summary>Initializes a new instance of the <see cref="MenuInput"/> class.</summary>
    public MenuInput()
    {
        onKeyDown = CreateHandler<KeyboardEventArgs>("onkeydown", e => reference!.HandleKeyDownAsync(e));
    }

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    [Inject]
    private PartIdGenerator IdGenerator { get; set; } = null!;

    [CascadingParameter]
    private MenuRootContext? RootContext { get; set; }

    [CascadingParameter]
    private PopupPortalContext? Portal { get; set; }

    [CascadingParameter]
    private DirectionProviderContext? DirectionContext { get; set; }

    /// <summary>Gets or sets a value indicating whether the input ignores user interaction.</summary>
    /// <value>The default is <see langword="false"/>. The input is also disabled while its menu is.</value>
    [Parameter]
    public bool Disabled { get; set; }

    /// <inheritdoc />
    protected override string DefaultTagName => "input";

    /// <inheritdoc />
    protected override MenuInputState State => state;

    /// <inheritdoc />
    protected override bool UsesGeneratedId => true;

    /// <inheritdoc />
    private protected override IConsumerTaskOwner? OutlivingOwner => RootContext?.FailureOwner;

    /// <summary>Gets a task that completes when the input's <c>menu-filter</c> handle is attached.</summary>
    internal Task FilterAttached => module?.Attached ?? Task.CompletedTask;

    // MNU-EDGE-04, STR-15. The handle's options follow the root's open state and the filter's query, and its reports reach
    // the provider (MNU-EVT-16) and the part's state (MNU-STA-22, M5 track 12's design point 5 (a)).
    /// <inheritdoc />
    protected override void OnInitialized()
    {
        MenuFilterRootContext current = RootContext?.Filter ?? throw MenuParts.MissingFilter("Input");
        filter = current;
        frozenValue = current.Query;
        subscription = RootContext.Subscribe(OnRootChanged);
        open = subscription.Select(MenuSelectors.Open);
        keyboardOpen = subscription.Select(MenuSelectors.KeyboardOpen);
        filterSubscription = current.Subscribe(OnFilterChanged);
        inputRegistration = current.RegisterInput();
        module = new MenuFilterModuleAttachment(JSRuntime);
        // The sweep of 2026-12-02 (ADR 05 Amendments 2026-12-02): a report's failure, the consumer's OnValueChange or
        // OnOpenChange among it, reaches the part instead of a discarded task.
        module.Twin.ValueChanged += change => InvokeObserved(() => RequestQueryAsync(current, change));

        // The question comes behind the Clear's click, whose request has run by then, also a canceled one.
        module.Twin.KeysWait += wait => InvokeObserved(() => AcknowledgeAsync(wait.Seq));
        module.Twin.HighlightedChanged += highlighted => _ = InvokeAsync(() => SetHighlighted(highlighted));

        // MenuRoot.tsx:622-638 (M5 track 12, granted by the orchestrator 2026-11-11): under virtual focus the Input holds
        // real focus and carries the list's reference handle (aria-activedescendant, the navigation keys).
        reference = new CompositeRootBehavior(JSRuntime, IdGenerator, StateHasChanged, DispatchExceptionAsync, onKeyDown);
        reference.SetList(RootContext.List, CompositeListRole.Reference);
        reference.IsFilterField = true;

        // Design point 6 (a): the router asks `navigate` before composite's handle; both read one verdict per keydown.
        module.Twin.NavigationDecider = reference.DecideKeyDownOnce;

        // The module lets the input's editing keys through to Blazor (API-59: the consumer runs once per keydown).
        reference.DecidedKeysMayPropagate = true;
        module.Twin.OwnedKey += report => filter?.MarkOwnedKey(report.Event?.Key);

        // MNU-KEY-26 (useMenuFilterKeyDown.ts:179-192): Shift+Tab in the input closes the menu with focus-out; the focus
        // manager returns focus on the close.
        module.Twin.KeySettler = ReachRendersAsync;
        module.Twin.FocusedOut += report => InvokeObserved(() => RootContext.RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.FocusOut, report.Event)));
        base.OnInitialized();
    }

    /// <inheritdoc />
    protected override void OnParametersSet()
    {
        reference!.SetConsumerAttributes(AdditionalAttributes);

        // MenuFilterPopup.tsx:38-50: the popup focuses the input on open, by its id.
        filter!.SetInputId(Id);
    }

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (!Enabled)
        {
            turn?.Rendered();
        }

        if (Element is not { } element)
        {
            return;
        }

        filter?.SetInputElement(element);
        await PopupPortalContext.WhenMoved(Portal);
        Task referenceSync = reference!.AfterRenderAsync(Enabled, element, Id);
        await module!.SyncAsync(element, Options());
        await referenceSync;
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            turn?.End();
            subscription?.Dispose();
            filterSubscription?.Dispose();
            reference?.Dispose();
            inputRegistration?.Dispose();
            if (filter is not null && string.Equals(filter.InputId, Id, StringComparison.Ordinal))
            {
                filter.SetInputId(null);
                filter.SetInputElement(null);
            }

            if (module is not null)
            {
                _ = module.DisposeAsync().AsTask();
            }
        }

        base.Dispose(disposing);
    }

    // MNU-DOM-21 (filter-dropdown/input/FilterDropdownInput.tsx:44-53, 150-163; menu/input/MenuInput.tsx:32-65), API-59: the
    // id stays on the part's own element (issue 115); disabled is the root's or the part's. value is the committed query of
    // the first render, then frozen: the module writes later ones by revision (C# -> JS, the `checked` handover of ADR 04
    // Amendments 2026-10-22), so a render never overwrites a keystroke still on its way; aria-activedescendant and
    // data-highlighted are the browser-side behaviors'.
    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes)
    {
        turn?.Rendered();
        attributes.Set("type", "text");
        attributes.Set("role", "searchbox");
        attributes.Set("inputmode", "search");
        attributes.Set("autocomplete", "off");
        attributes.Set("spellcheck", "false");
        attributes.Set("autocorrect", "off");
        attributes.Set("autocapitalize", "none");
        if (filter!.ListId is { } listId)
        {
            attributes.Set("aria-controls", listId);
        }

        if (Disabled || RootContext!.State.Disabled)
        {
            attributes.Set("disabled", true);
        }

        attributes.Set("value", frozenValue);
        reference!.AddAttributes(attributes, Id);
    }

    /// <inheritdoc />
    protected override bool ForwardsConsumerHandler(string eventName) => reference!.ForwardsConsumerHandler(eventName);

    private void RequestRender() => _ = InvokeAsync(StateHasChanged);

    // The render the input makes for a query, which the filter asks for behind those of the items it shows and hides, and behind
    // the consumer's: once it has run, theirs have too, also on a circuit that held them back (RenderTurn).
    private void OnFilterChanged() => _ = InvokeAsync(() => filtered = ReachRendersAsync());

    private Task ReachRendersAsync() => IsDisposed ? Task.CompletedTask : (turn ??= new RenderTurn(StateHasChanged)).ReachAsync();

    // MNU-ANI-09's and FOC-14's notes of 2026-12-17: the menu's session sends its open state with the commit, ahead of the
    // render's batch. The Input sends its own then too; sent after the render, it reached a Server page one round trip after
    // the popup was drawn, and the keys and the text typed until then met an input that had the old state.
    private void OnRootChanged()
    {
        InvokeObserved(SendOptionsAsync);
        RequestRender();
    }

    private Task SendOptionsAsync() => module?.UpdateIfAttachedAsync(Options()) ?? Task.CompletedTask;

    // The Input's options: with a change of the open state, after each render and with the acknowledgement of an edit.
    private MenuFilterOptions Options() => new()
    {
        Part = MenuFilterTwin.InputPart,
        MenuKey = RootContext!.SessionToken,
        Value = filter!.Query,
        ValueRevision = filter.QueryRevision,
        InputAck = inputAck == 0 ? null : inputAck,
        Open = open!.Value,
        KeyboardOpen = keyboardOpen!.Value,
        DecidesKeyDown = AdditionalAttributes?.ContainsKey("onkeydown") == true,
        ReportsOwnedKeys = filter?.PopupHandlesKeyDown == true ? true : null,

        // MNU-FOC-14: an "always" highlight survives focus coming back from an item.
        AutoHighlight = filter is { AutoHighlight: var auto } && auto.IsAlways ? "always" : null,

        // useMenuFilterKeyDown.ts:38-46: the router's table reads the menu's orientation and direction.
        Orientation = RootContext.Orientation == Orientation.Horizontal ? "horizontal" : "vertical",
        Rtl = DirectionProviderContext.Read(DirectionContext) == TextDirection.Rtl,
    };

    // MNU-STA-18 (FilterDropdownRoot.tsx:98-184): Base UI filters in the input's change event, so a key that acts on the list
    // meets the items of the query typed before it. The module holds such a key until this echo of the edit's number, sent
    // whether the query changed, stayed or was canceled. The echo is queued behind the request's renders, so it reaches the
    // browser after their batches, without waiting for the after-render work.
    private async Task RequestQueryAsync(MenuFilterRootContext current, MenuFilterValueChange change)
    {
        // ADR 21, decision 4: the module sends an edit again whose report, or only the answer to it, the connection took.
        if (change.Seq != 0 && change.Seq <= requestedEdit)
        {
            return;
        }

        // One sent again behind a press on the Clear has a new number, which is answered in any case.
        bool made = change.Again != 0 && change.Again <= requestedEdit;
        requestedEdit = change.Seq;
        try
        {
            if (!made)
            {
                await current.RequestQueryAsync(
                    change.Value,
                    string.Equals(change.Reason, "input-clear", StringComparison.Ordinal) ? EventReason.InputClear : EventReason.InputChange,
                    change.Event);
            }
        }
        finally
        {
            InvokeObserved(() => AcknowledgeAsync(change.Seq));
        }
    }

    // The list's own render sends the items that came back only once the page has acknowledged it, a round trip later, and the
    // keys behind the edit would not find them (the comparison of 2026-12-24).
    private async Task AcknowledgeAsync(int seq)
    {
        await filtered;
        if (seq <= inputAck)
        {
            return;
        }

        // Not before: a render of the input, an earlier edit's for one, sends the number too.
        Task items = RootContext!.List.List.FlushAsync();
        inputAck = seq;
        await SendOptionsAsync();
        await items;
    }

    private void SetHighlighted(bool highlighted)
    {
        if (state.Highlighted != highlighted)
        {
            state = new MenuInputState(highlighted);
            StateHasChanged();
        }
    }
}
