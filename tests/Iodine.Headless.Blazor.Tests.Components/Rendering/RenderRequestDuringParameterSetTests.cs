using Bunit;
using Iodine.Headless.Blazor.Rendering;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;

namespace Iodine.Headless.Blazor.Tests.Components.Rendering;

/// <summary>
/// ADR 16 rule 11: the skip is for the render a parent asks for. A part that asks for a render itself, through its store
/// subscription or a context's notification, renders, also when the request comes while its parameters are being set: from its
/// own <c>OnParametersSet</c>, or from a child that renders inside the set, as one does when the parameters are set outside a
/// render batch (a cascading value that changes on its own).
/// </summary>
public sealed class RenderRequestDuringParameterSetTests : BunitContext
{
    public RenderRequestDuringParameterSetTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
    }

    [Fact(DisplayName = "port: a render a part requests from its own parameter set is not skipped")]
    [Trait("Requirement", "ADR16-11")]
    public void A_render_requested_from_the_parts_own_parameter_set_is_not_skipped()
    {
        IRenderedComponent<RequestingPart> cut = Render<RequestingPart>();
        Assert.Equal("1", cut.Find("div").GetAttribute("data-number"));

        cut.Render();

        Assert.Equal("2", cut.Find("div").GetAttribute("data-number"));
    }

    [Fact(DisplayName = "port: a render a child requests of a part while the part's parameters are set outside a render batch is not skipped")]
    [Trait("Requirement", "ADR16-11")]
    public void A_render_a_child_requests_inside_the_parameter_set_is_not_skipped()
    {
        IRenderedComponent<HostingPart> cut = Render<HostingPart>();
        Assert.Equal("0", cut.Find("div").GetAttribute("data-number"));

        // The part's state changed, so its parent's render is not skipped; its child then reports a new number.
        cut.Instance.Replace();
        cut.Instance.Pending = true;
        cut.InvokeAsync(() => cut.Instance.SetParametersAsync(ParameterView.Empty));

        Assert.Equal("1", cut.Find("div").GetAttribute("data-number"));
    }

    // A library part as the generated assignment leaves it: the parameters are assigned and none changed.
    private abstract class NumberedPart : PartBase<SampleRootState>
    {
        private SampleRootState state = new(false, Orientation.Horizontal, null);

        protected int Number { get; set; }

        protected override string DefaultTagName => "div";

        protected override SampleRootState State => state;

        public void Replace() => state = state with { };

        protected override void AddPartAttributes(AttributeList attributes) =>
            attributes.Set("data-number", Number.ToString(System.Globalization.CultureInfo.InvariantCulture));

        private protected override bool TryAssignParameters(in ParameterView parameters, out bool changed)
        {
            changed = false;
            return true;
        }
    }

    private sealed class RequestingPart : NumberedPart
    {
        protected override void OnParametersSet()
        {
            Number++;
            ((Iodine.Headless.Blazor.Store.IRenderNotifier)this).RequestRender();
        }
    }

    private sealed class HostingPart : NumberedPart
    {
        public bool Pending { get; set; }

        protected override void BuildAfterElement(Microsoft.AspNetCore.Components.Rendering.RenderTreeBuilder builder)
        {
            builder.OpenComponent<ReportingChild>(0);
            builder.AddComponentParameter(1, nameof(ReportingChild.Report), (Action)Reported);
            builder.CloseComponent();
        }

        private void Reported()
        {
            if (Pending)
            {
                Pending = false;
                Number++;
                StateHasChanged();
            }
        }
    }

    private sealed class ReportingChild : ComponentBase
    {
        [Parameter]
        public Action? Report { get; set; }

        protected override void OnParametersSet() => Report?.Invoke();
    }
}
