using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor;

// DLG §3.9 state object (dialog/close/DialogClose.tsx:37).
/// <summary>Represents the state of a dialog's close button, which the part exposes as data attributes and passes to its class and style functions.</summary>
/// <param name="Disabled">A value indicating whether the button is disabled; projected as <c>data-disabled</c>.</param>
[PartState]
public sealed partial record DialogCloseState(bool Disabled);

// dialog/close/DialogCloseDataAttributes.ts (DLG-DOM-24).
/// <summary>Provides the names of the data attributes a dialog's close button renders.</summary>
public static class DialogCloseDataAttributes
{
    /// <summary>Represents the attribute present while the button is disabled: <c>data-disabled</c>.</summary>
    public const string Disabled = "data-disabled";
}

// Base UI's Dialog.Close (dialog/close/DialogClose.tsx); the contract is docs/components/dialog.md (§3.9, §5.6). A thin part
// over DialogCloseBehavior, which AlertDialogClose shares (ADR 08 Amendments 2026-10-27).
/// <summary>Represents a button that closes the dialog, Base UI's <c>Dialog.Close</c>, rendered as a <c>button</c>.</summary>
public sealed partial class DialogClose : PartBase<DialogCloseState>, IClosePart
{
    private static readonly DialogCloseState[] s_states = [new(false), new(true)];

    private readonly EventCallback onClick;
    private EventCallback onKeyDown;
    private EventCallback onKeyUp;
    private DialogCloseBehavior? behavior;

    /// <summary>Initializes a new instance of the <see cref="DialogClose"/> class.</summary>
    public DialogClose()
    {
        onClick = CreateHandler<MouseEventArgs>("onclick", e => behavior!.HandleClickAsync(e, Disabled));
    }

    [Inject]
    private IJSRuntime JSRuntime { get; set; } = null!;

    [Inject]
    private ILogger<DialogClose> Logger { get; set; } = null!;

    [Inject]
    private ButtonDevelopmentLog DevelopmentLog { get; set; } = null!;

    [Inject]
    private PartIdGenerator IdGenerator { get; set; } = null!;

    [CascadingParameter]
    private IDialogRootContext? Context { get; set; }

    // DLG-API-22
    /// <summary>Gets or sets a value indicating whether the rendered element is a native <c>button</c>.</summary>
    /// <value>The default is <see langword="true"/>; set it to <see langword="false"/> when <c>Render</c> substitutes another element.</value>
    [Parameter]
    public bool NativeButton { get; set; } = true;

    // DLG-API-23
    /// <summary>Gets or sets a value indicating whether the button is disabled.</summary>
    /// <value>The default is <see langword="false"/>.</value>
    [Parameter]
    public bool Disabled { get; set; }

    /// <inheritdoc />
    string? IClosePart.ElementName => CloseParts.NameOf(Enabled, Element, Id);

    /// <inheritdoc />
    protected override string DefaultTagName => "button";

    /// <inheritdoc />
    protected override DialogCloseState State => s_states[Disabled ? 1 : 0];

    // ADR 02 decision 1: under a substitute callback the button's twin finds the element by id.
    /// <inheritdoc />
    protected override bool UsesGeneratedId => RenderFunction is not null;

    /// <inheritdoc />
    private protected override IConsumerTaskOwner? OutlivingOwner => Context as IConsumerTaskOwner;

    // For the fixtures: completes once the button's handle is attached.
    internal Task TwinAttached => behavior?.TwinAttached ?? Task.CompletedTask;

    /// <inheritdoc />
    protected override void OnInitialized()
    {
        if (Context is null)
        {
            throw DialogParts.MissingRoot("Dialog");
        }

        behavior = new DialogCloseBehavior(JSRuntime, Logger, DevelopmentLog, IdGenerator, StateHasChanged, DispatchExceptionAsync, default, default);
        base.OnInitialized();
    }

    /// <inheritdoc />
    protected override void OnParametersSet()
    {
        behavior!.Apply(this, Context!, NativeButton, Disabled, AdditionalAttributes);
        if (behavior.HasConsumerKeyDown && !onKeyDown.HasDelegate)
        {
            onKeyDown = CreateHandler<KeyboardEventArgs>("onkeydown", behavior.HandleKeyDownAsync);
            behavior.SetKeyHandlers(onKeyDown, onKeyUp);
        }

        if (behavior.HasConsumerKeyUp && !onKeyUp.HasDelegate)
        {
            onKeyUp = CreateHandler<KeyboardEventArgs>("onkeyup", behavior.HandleKeyUpAsync);
            behavior.SetKeyHandlers(onKeyDown, onKeyUp);
        }
    }

    /// <inheritdoc />
    protected override Task OnAfterRenderAsync(bool firstRender) => behavior!.OnAfterRenderAsync(Enabled, Element, Id, Disabled);

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            behavior?.Dispose();
        }

        base.Dispose(disposing);
    }

    /// <inheritdoc />
    protected override void AddPartAttributes(AttributeList attributes) => behavior!.AddAttributes(attributes, Id, Disabled, onClick);

    /// <inheritdoc />
    protected override bool ForwardsConsumerHandler(string eventName) => behavior!.ForwardsConsumerHandler(eventName);
}
