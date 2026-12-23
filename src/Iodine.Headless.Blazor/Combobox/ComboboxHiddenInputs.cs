using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Iodine.Headless.Blazor;

// CMB-DOM-18/19 (AriaCombobox.tsx:1584-1721): React renders the root, and with it the hidden inputs, at every change of the values.
// As SelectHiddenInputs, a child component of the root, so such a change renders the inputs alone and never the root's children
// (ADR 16 rules 8, 9). It renders with the root as well, whose parameters and state the other attributes follow.
/// <summary>Renders the hidden inputs of a combobox-family root.</summary>
internal sealed class ComboboxHiddenInputs : IComponent
{
    private static readonly RenderFragment s_empty = static _ => { };

    private RenderHandle handle;
    private RenderFragment content = s_empty;

    /// <summary>Gets or sets the inputs, as the root's behavior builds them.</summary>
    [Parameter]
    public RenderFragment? Content { get; set; }

    /// <summary>Gets or sets what takes the component's own render: called once, with the first parameters.</summary>
    [Parameter]
    public Action<Action>? Attached { get; set; }

    /// <inheritdoc />
    public Task SetParametersAsync(ParameterView parameters)
    {
        bool first = Attached is null;
        parameters.SetParameterProperties(this);
        content = Content ?? s_empty;
        if (first)
        {
            Attached?.Invoke(Render);
        }

        Render();
        return Task.CompletedTask;
    }

    /// <inheritdoc />
    public void Attach(RenderHandle renderHandle) => handle = renderHandle;

    private void Render() => handle.Render(content);
}
