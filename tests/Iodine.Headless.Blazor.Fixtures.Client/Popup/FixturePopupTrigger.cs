using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.Logging;

namespace Iodine.Headless.Blazor.Fixtures.Client.PopupFixtures;

/// <summary>
/// The test-only popup trigger at L4: a <c>button</c> composing <see cref="PopupTriggerBehavior{TStore, TState, TPayload}"/>.
/// It requests its toggle from a C# <c>onclick</c> (design point 4 of M4 track 1, settled by the orchestrator 2026-10-27:
/// test-only code; the families press through the <c>interactions</c> module).
/// </summary>
/// <typeparam name="TPayload">The type of the payload the trigger carries.</typeparam>
[CascadingTypeParameter(nameof(TPayload))]
public sealed class FixturePopupTrigger<TPayload> : PartBase<FixturePopupTriggerState>
{
    private static readonly StateAttributesMapping<FixturePopupTriggerState> s_mapping = PopupStateMapping.CreateTrigger<FixturePopupTriggerState>();

    private readonly PopupTriggerBehavior<FixturePopupStore<TPayload>, FixturePopupStoreState<TPayload>, TPayload> behavior;
    private readonly EventCallback onClick;
    private readonly TaskCompletionSource attached = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private FixturePopupTriggerState state = new(false);
    private bool payloadSupplied;

    public FixturePopupTrigger()
    {
        behavior = new(this, "FixturePopupTrigger", StateHasChanged);
        onClick = CreateHandler<MouseEventArgs>("onclick", OnClickAsync);
    }

    // PSH-EDGE-02 (issue 555): as the families' triggers, it gives a handle that no root has used its logger.
    [Inject]
    private ILogger<FixturePopupTrigger<TPayload>> Logger { get; set; } = null!;

    [CascadingParameter]
    private FixturePopupStore<TPayload>? RootStore { get; set; }

    [Parameter]
    public FixturePopupHandle<TPayload>? Handle { get; set; }

    [Parameter]
    public TPayload? Payload { get; set; }

    /// <summary>Gets a task that completes once the trigger has registered its element with the store (issue 306).</summary>
    public Task Attached => attached.Task;

    protected override string DefaultTagName => "button";

    // The pipeline reads the state before the part's attributes, so the record follows the store here.
    protected override FixturePopupTriggerState State
    {
        get
        {
            if (state.Open != behavior.IsOpenedByTrigger)
            {
                state = new FixturePopupTriggerState(behavior.IsOpenedByTrigger);
            }

            return state;
        }
    }

    protected override StateAttributesMapping<FixturePopupTriggerState>? StateAttributesMapping => s_mapping;

    protected override bool UsesGeneratedId => true;

    public override Task SetParametersAsync(ParameterView parameters)
    {
        payloadSupplied = parameters.TryGetValue<TPayload>(nameof(Payload), out _);
        return base.SetParametersAsync(parameters);
    }

    protected override void OnParametersSet()
    {
        behavior.Apply(RootStore, Handle, Id, Element, payloadSupplied, Payload, "Iodine: `FixturePopupTrigger` must be either used within a `FixturePopupRoot` component or provided with a handle.", Logger);
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        await behavior.OnAfterRenderAsync(Element);
        if (Element is not null)
        {
            attached.TrySetResult();
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            behavior.Dispose();
        }

        base.Dispose(disposing);
    }

    protected override void AddPartAttributes(AttributeList attributes)
    {
        attributes.Set("onclick", onClick);
        behavior.AddAttributes(attributes, ariaExpanded: true, ariaHasPopup: "dialog");
    }

    // FLT-ALG-16's toggle, reduced: a press closes the popup this trigger owns, and otherwise opens it with this trigger.
    private Task OnClickAsync(MouseEventArgs e)
    {
        FixturePopupStore<TPayload> store = behavior.Store;
        bool open = !(store.IsOpen && store.Popup.IsTriggerActive(Id));
        return store.RequestOpenAsync(open, new OpenChangeEventDetails(EventReason.TriggerPress, EventSnapshot.FromEventArgs(e), new EventTrigger(Id, Element)));
    }
}

/// <summary>
/// Lets this host build against the source of <c>1.0.0-rc.2</c> too, as the red check builds it (decision record 11, section 3): the
/// behavior's <c>Apply</c> took no logger there. Where the behavior has one that does, C# prefers it and nothing calls this.
/// </summary>
internal static class BaseBranchPopupTrigger
{
    public static void Apply<TPayload>(
        this PopupTriggerBehavior<FixturePopupStore<TPayload>, FixturePopupStoreState<TPayload>, TPayload> behavior,
        FixturePopupStore<TPayload>? cascadedStore,
        PopupHandle<TPayload>? handle,
        string? triggerId,
        ElementReference? element,
        bool payloadSupplied,
        TPayload? triggerPayload,
        string missingRootMessage,
        ILogger? _) =>
        behavior.Apply(cascadedStore, handle, triggerId, element, payloadSupplied, triggerPayload, missingRootMessage);
}
