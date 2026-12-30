using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.Logging;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>The state of the test-only trigger: whether the popup is open and owned by it.</summary>
[PartState]
public sealed partial record TestPopupTriggerState(bool Open);

/// <summary>
/// A test-only popup trigger: a <c>button</c> that composes <see cref="PopupTriggerBehavior{TStore, TState, TPayload}"/>.
/// It requests its toggle from a C# <c>onclick</c> (design point 4 of M4 track 1, settled by the orchestrator 2026-10-27:
/// test-only code, never a part's; the families press through the <c>interactions</c> module's <c>press</c>).
/// </summary>
[CascadingTypeParameter(nameof(TPayload))]
public sealed class TestPopupTrigger<TPayload> : PartBase<TestPopupTriggerState>
{
    private static readonly StateAttributesMapping<TestPopupTriggerState> s_mapping = PopupStateMapping.CreateTrigger<TestPopupTriggerState>();

    private readonly PopupTriggerBehavior<TestPopupStore<TPayload>, TestPopupStoreState<TPayload>, TPayload> behavior;
    private readonly EventCallback onClick;
    private TestPopupTriggerState state = new(false);
    private bool payloadSupplied;

    public TestPopupTrigger()
    {
        behavior = new(this, "TestPopupTrigger", StateHasChanged);
        onClick = CreateHandler<MouseEventArgs>("onclick", OnClickAsync);
    }

    // PSH-EDGE-02 (issue 555): as the families' triggers, it gives a handle that no root has used its logger.
    [Inject]
    private ILogger<TestPopupTrigger<TPayload>> Logger { get; set; } = null!;

    [CascadingParameter]
    private TestPopupStore<TPayload>? RootStore { get; set; }

    [Parameter]
    public TestPopupHandle<TPayload>? Handle { get; set; }

    [Parameter]
    public TPayload? Payload { get; set; }

    internal PopupTriggerBehavior<TestPopupStore<TPayload>, TestPopupStoreState<TPayload>, TPayload> Behavior => behavior;

    public string? TriggerId => Id;

    public int Renders { get; private set; }

    protected override string DefaultTagName => "button";

    // The pipeline reads the state before the part's attributes, so the record follows the store here.
    protected override TestPopupTriggerState State
    {
        get
        {
            if (state.Open != behavior.IsOpenedByTrigger)
            {
                state = new TestPopupTriggerState(behavior.IsOpenedByTrigger);
            }

            return state;
        }
    }

    protected override StateAttributesMapping<TestPopupTriggerState>? StateAttributesMapping => s_mapping;

    protected override bool UsesGeneratedId => true;

    public override Task SetParametersAsync(ParameterView parameters)
    {
        payloadSupplied = parameters.TryGetValue<TPayload>(nameof(Payload), out _);
        return base.SetParametersAsync(parameters);
    }

    protected override void OnParametersSet()
    {
        behavior.Apply(RootStore, Handle, Id, Element, payloadSupplied, Payload, "Iodine: `TestPopupTrigger` must be either used within a `TestPopupRoot` component or provided with a handle.", Logger);
    }

    protected override Task OnAfterRenderAsync(bool firstRender) => behavior.OnAfterRenderAsync(Element);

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
        Renders++;
        attributes.Set("onclick", onClick);
        behavior.AddAttributes(attributes, ariaExpanded: true, ariaHasPopup: "dialog");
    }

    // FLT-ALG-16's toggle, reduced: a press closes the popup this trigger owns, and otherwise opens it with this trigger.
    private Task OnClickAsync(MouseEventArgs e)
    {
        TestPopupStore<TPayload> store = behavior.Store;
        bool open = !(store.IsOpen && store.Popup.IsTriggerActive(Id));
        return store.RequestOpenAsync(open, new OpenChangeEventDetails(EventReason.TriggerPress, EventSnapshot.FromEventArgs(e), new EventTrigger(Id, Element)));
    }
}
