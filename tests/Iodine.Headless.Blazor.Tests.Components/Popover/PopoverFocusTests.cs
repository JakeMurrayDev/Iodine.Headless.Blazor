using System.Text.Json;
using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// L2: Popover's popup composes the focus manager (PopoverPopup.tsx:108-122; FLT §4.8, PR 128's
/// <c>FocusManagerBehavior</c>): what the <c>focus-manager</c> handle is sent for Popover's props, and the focus targets'
/// resolvers called with the open and close interaction types (ADR 08 Amendments 2026-10-28).
/// </summary>
public sealed class PopoverFocusTests : IDisposable
{
    private readonly PopoverTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "port: the popup's focus manager takes Popover's props: not trapped, restoring to the popup, anchored at the active trigger with its guards")]
    [Trait("Requirement", "POP-FOC-01")]
    [Trait("Requirement", "POP-STA-10")]
    public async Task The_focus_manager_takes_Popovers_props()
    {
        IRenderedComponent<PopupTestHost> cut = Render(new PopoverSpec());

        await test.PressAsync(cut, "trigger-1", open: true);

        JsonElement options = Options();
        Assert.False(options.GetProperty("modal").GetBoolean());
        Assert.False(options.GetProperty("disabled").GetBoolean());
        Assert.True(options.GetProperty("initialFocus").GetBoolean());
        Assert.Equal("popup", options.GetProperty("restoreFocus").GetString());
        Assert.Equal("mouse", options.GetProperty("openInteractionType").GetString());
        Assert.Equal("trigger-1", options.GetProperty("domReferenceId").GetString());
        Assert.True(options.GetProperty("triggerFocusGuards").GetBoolean());
        Assert.StartsWith("base-ui-", options.GetProperty("sessionToken").GetString(), StringComparison.Ordinal);
    }

    // ADR 04 Amendments 2026-12-29, "the guards of a popup that is open again".
    [Fact(DisplayName = "port: the options of a Popover's trigger tell the guards of a popover that opened again from the ones before")]
    [Trait("Requirement", "POP-FOC-04")]
    public async Task The_options_tell_the_guards_of_a_popover_that_opened_again_from_the_ones_before()
    {
        IRenderedComponent<PopupTestHost> cut = Render(new PopoverSpec());
        await test.PressAsync(cut, "trigger-1", open: true);
        string first = test.LastPopupOptions("trigger")!;

        await test.PressAsync(cut, "trigger-1", open: false);
        await test.PressAsync(cut, "trigger-1", open: true);

        string again = test.LastPopupOptions("trigger")!;
        Assert.Contains("\"guards\":true", first, StringComparison.Ordinal);
        Assert.Contains("\"guards\":true", again, StringComparison.Ordinal);
        Assert.NotEqual(first, again);
    }

    [Theory(DisplayName = "port: the focus manager traps focus only for a modal popover with a close part")]
    [InlineData(false, false, false)]
    [InlineData(true, false, false)]
    [InlineData(true, true, true)]
    [Trait("Requirement", "POP-STA-10")]
    [Trait("Requirement", "POP-FOC-02")]
    public async Task The_focus_manager_traps_focus_only_for_a_modal_popover_with_a_close_part(bool modal, bool close, bool trapped)
    {
        IRenderedComponent<PopupTestHost> cut = Render(new PopoverSpec { Modal = modal, CloseInside = close });

        await test.PressAsync(cut, "trigger-1", open: true);

        Assert.Equal(trapped, Options().GetProperty("modal").GetBoolean());
    }

    [Fact(DisplayName = "port: a hover-opened popover disables the focus manager")]
    [Trait("Requirement", "POP-FOC-08")]
    public async Task A_hover_opened_popover_disables_the_focus_manager()
    {
        IRenderedComponent<PopupTestHost> cut = Render(new PopoverSpec { OpenOnHover = true });

        await test.HoverAsync(cut, "trigger-1", open: true);

        Assert.True(Options().GetProperty("disabled").GetBoolean());
    }

    [Fact(DisplayName = "port: a touch open focuses the popup itself by default")]
    [Trait("Requirement", "POP-FOC-03")]
    public async Task A_touch_open_focuses_the_popup_itself_by_default()
    {
        IRenderedComponent<PopupTestHost> cut = Render(new PopoverSpec());

        await test.PressAsync(cut, "trigger-1", open: true, pointerType: "touch");

        JsonElement options = Options();
        Assert.True(options.GetProperty("initialFocus").GetBoolean());
        Assert.True(options.TryGetProperty("initialFocusElement", out JsonElement element) && element.ValueKind == JsonValueKind.Number);
    }

    [Fact(DisplayName = "port: the initial focus resolver gets the open interaction type, and no target moves no focus")]
    [Trait("Requirement", "POP-API-21")]
    public async Task The_initial_focus_resolver_gets_the_open_interaction_type()
    {
        List<InteractionType> calls = [];
        IRenderedComponent<PopupTestHost> cut = Render(new PopoverSpec
        {
            InitialFocusResolver = type =>
            {
                calls.Add(type);
                return null;
            },
        });

        await test.PressAsync(cut, "trigger-1", open: true, pointerType: "pen");

        Assert.Contains(InteractionType.Pen, calls);
        Assert.False(Options().GetProperty("initialFocus").GetBoolean());
    }

    [Fact(DisplayName = "port: the final focus resolver gets the close interaction type and names the element focus returns to")]
    [Trait("Requirement", "POP-API-22")]
    public async Task The_final_focus_resolver_gets_the_close_interaction_type()
    {
        List<InteractionType> calls = [];
        IRenderedComponent<PopupTestHost> cut = Render(new PopoverSpec
        {
            FinalFocusResolver = type =>
            {
                calls.Add(type);
                return "elsewhere";
            },
        });
        await test.PressAsync(cut, "trigger-1", open: true);

        await test.SessionRequestAsync(cut, open: false, reason: "escape-key", eventJson: PopoverTestContext.Key("Escape"));

        Assert.Equal(InteractionType.Keyboard, calls[^1]);
        Assert.Equal("elsewhere", Options().GetProperty("returnFocusId").GetString());
    }

    [Fact(DisplayName = "port: the trigger asks the popup module to watch its guards while it owns the open, untrapped popover")]
    [Trait("Requirement", "POP-STR-14")]
    [Trait("Requirement", "POP-FOC-04")]
    public async Task The_trigger_asks_the_module_to_watch_its_guards()
    {
        IRenderedComponent<PopupTestHost> cut = Render(new PopoverSpec());

        await test.PressAsync(cut, "trigger-1", open: true);

        JsonElement options = JsonDocument.Parse(test.LastPopupOptions("trigger")!).RootElement;
        Assert.True(options.GetProperty("trigger").GetProperty("guards").GetBoolean());
        Assert.Equal(cut.Find("[data-testid=\"popup\"]").Id, options.GetProperty("trigger").GetProperty("popupId").GetString());
        Assert.StartsWith("base-ui-", options.GetProperty("sessionToken").GetString(), StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: a focused trigger guard closes the popover with focus-out, its event and the guard as the trigger")]
    [Trait("Requirement", "POP-FOC-04")]
    [Trait("Requirement", "POP-EVT-05")]
    public async Task A_focused_trigger_guard_closes_the_popover()
    {
        List<OpenChangeEventDetails> closes = [];
        IRenderedComponent<PopupTestHost> cut = Render(new PopoverSpec
        {
            OnOpenChange = EventCallback.Factory.Create<ValueChangeEventArgs<bool>>(this, args =>
            {
                if (!args.Value)
                {
                    closes.Add((OpenChangeEventDetails)args.Details);
                }
            }),
        });
        await test.PressAsync(cut, "trigger-1", open: true);
        PopupTwin twin = test.PopupTwinOf("trigger");

        await cut.InvokeAsync(() => twin.OnGuardFocus("""{"guard":"before","event":{"kind":"FocusEvent","type":"focusin"}}"""));

        OpenChangeEventDetails details = Assert.Single(closes);
        Assert.Equal(EventReason.FocusOut, details.Reason);
        Assert.Equal("focusin", details.Event.Type);
        Assert.Null(details.Trigger?.Id);
        Assert.NotNull(details.Trigger?.Element);
        Assert.Equal("false", cut.Find("[data-testid=\"trigger-1\"]").GetAttribute("aria-expanded"));
    }

    // The review of 2026-12-03 (ADR 04 Amendments 2026-12-03): the guard's close claims the session's close in the browser,
    // so the trigger answers it, canceled or not, as the focus manager answers its own focus-out close.
    [Fact(DisplayName = "port: a focused trigger guard's close is answered in the trigger's popup options, canceled or not")]
    [Trait("Requirement", "POP-FOC-04")]
    [Trait("Requirement", "FLT-FOC-06")]
    public async Task A_focused_trigger_guards_close_is_answered()
    {
        IRenderedComponent<PopupTestHost> cut = Render(new PopoverSpec
        {
            OnOpenChange = EventCallback.Factory.Create<ValueChangeEventArgs<bool>>(this, args =>
            {
                if (!args.Value)
                {
                    args.Details.Cancel();
                }
            }),
        });
        await test.PressAsync(cut, "trigger-1", open: true);
        PopupTwin twin = test.PopupTwinOf("trigger");

        await cut.InvokeAsync(() => twin.OnGuardFocus("""{"guard":"before","event":{"kind":"FocusEvent","type":"focusin"}}"""));

        Assert.Equal("true", cut.Find("[data-testid=\"trigger-1\"]").GetAttribute("aria-expanded"));
        Assert.Contains("\"answered\":1", test.LastPopupOptions("trigger") ?? string.Empty, StringComparison.Ordinal);
    }

    // The final review: the answer carries the outcome, so the module keeps the claim for the session's relay of a committed
    // close, whatever the order of the answer and the closing render.
    [Fact(DisplayName = "port: a focused trigger guard's committed close is answered with its outcome in the trigger's popup options")]
    [Trait("Requirement", "POP-FOC-04")]
    [Trait("Requirement", "FLT-FOC-06")]
    public async Task A_committed_trigger_guard_close_is_answered_with_its_outcome()
    {
        IRenderedComponent<PopupTestHost> cut = Render(new PopoverSpec());
        await test.PressAsync(cut, "trigger-1", open: true);
        PopupTwin twin = test.PopupTwinOf("trigger");

        await cut.InvokeAsync(() => twin.OnGuardFocus("""{"guard":"before","event":{"kind":"FocusEvent","type":"focusin"}}"""));

        Assert.Equal("false", cut.Find("[data-testid=\"trigger-1\"]").GetAttribute("aria-expanded"));
        string options = test.LastPopupOptions("trigger") ?? string.Empty;
        Assert.Contains("\"answered\":1", options, StringComparison.Ordinal);
        Assert.Contains("\"answeredClose\":true", options, StringComparison.Ordinal);
    }

    // The final review of 2026-12-03, item 5: a trigger that no longer renders its element when a guard close it attached is
    // answered (the consumer turned the part off while the guard's focus was on its way) still sends the answer to the role,
    // so the role releases the session close it claimed for that close.
    [Fact(DisplayName = "port: a trigger guard's close is answered to the attached role when the trigger no longer renders its element")]
    [Trait("Requirement", "POP-FOC-04")]
    [Trait("Requirement", "FLT-FOC-06")]
    public async Task A_trigger_guard_close_is_answered_when_the_trigger_no_longer_renders_its_element()
    {
        PopoverSpec spec = new();
        IRenderedComponent<PopupTestHost> cut = test.Render((builder, _) => PopoverTree.Build(builder, spec));
        await test.PressAsync(cut, "trigger-1", open: true);
        PopupTwin twin = test.PopupTwinOf("trigger");

        spec = spec with { TriggerEnabled = false };
        await cut.Instance.SetAsync("trigger-enabled", false);
        Assert.Empty(cut.FindAll("[data-testid=\"trigger-1\"]"));

        await cut.InvokeAsync(() => twin.OnGuardFocus("""{"guard":"before","event":{"kind":"FocusEvent","type":"focusin"}}"""));

        Assert.Contains("\"answered\":1", test.LastPopupOptions("trigger") ?? string.Empty, StringComparison.Ordinal);
    }

    private JsonElement Options() => JsonDocument.Parse(test.LastFocusOptions() ?? "{}").RootElement;

    private IRenderedComponent<PopupTestHost> Render(PopoverSpec spec) => test.Render((builder, _) => PopoverTree.Build(builder, spec));
}
