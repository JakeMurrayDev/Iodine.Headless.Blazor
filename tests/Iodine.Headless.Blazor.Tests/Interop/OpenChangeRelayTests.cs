using System.Text.Json;
using Iodine.Headless.Blazor.Interop;

namespace Iodine.Headless.Blazor.Tests.Interop;

/// <summary>
/// L1: the relay of a committed open change (ADR 04 Amendments 2026-10-27, the open-change relay; the record is track 1's,
/// settled by the orchestrator 2026-10-27; its JSON settled with the interactions track's shared names the same day). The
/// popup store builds it at commit and the <c>interactions</c> and <c>focus-manager</c> options carry it, so its JSON is the
/// contract those modules read to emit their internal <c>openchange</c> (FLT-EVT-02's reason, native event and trigger
/// element; the open state travels in each module's own options).
/// </summary>
public sealed class OpenChangeRelayTests
{
    [Fact]
    public void A_relay_is_built_from_the_committed_change_and_serializes_with_the_field_names_the_modules_read()
    {
        EventSnapshot click = new() { Kind = EventKind.PointerEvent, Type = "click", PointerType = "mouse" };

        OpenChangeRelay relay = OpenChangeRelay.From(3, EventReason.TriggerPress, click, "base-ui-5", closes: false);

        Assert.Equal(
            """{"revision":3,"reason":"trigger-press","eventKind":"PointerEvent","eventType":"click","pointerType":"mouse","triggerId":"base-ui-5"}""",
            JsonSerializer.Serialize(relay, IodineJsonContext.Default.OpenChangeRelay));
    }

    [Fact]
    public void A_relay_of_an_imperative_close_carries_the_placeholder_event_and_omits_the_pointer_type_and_the_trigger()
    {
        OpenChangeRelay relay = OpenChangeRelay.From(4, EventReason.ImperativeAction, EventSnapshot.CreatePlaceholder(), triggerId: null, closes: true);

        Assert.Equal(
            """{"revision":4,"reason":"imperative-action","eventKind":"Event","eventType":"base-ui","closes":true}""",
            JsonSerializer.Serialize(relay, IodineJsonContext.Default.OpenChangeRelay));
    }

    [Fact]
    public void A_relay_that_carries_a_coalesced_close_serializes_its_revision_and_reason_after_the_open()
    {
        OpenChangeRelay relay = OpenChangeRelay.From(6, EventReason.TriggerPress, EventSnapshot.CreatePlaceholder(), "base-ui-5", closes: false)
            with { CoalescedCloseRevision = 5, CoalescedCloseReason = "escape-key" };

        Assert.Equal(
            """{"revision":6,"reason":"trigger-press","eventKind":"Event","eventType":"base-ui","triggerId":"base-ui-5","coalescedCloseRevision":5,"coalescedCloseReason":"escape-key"}""",
            JsonSerializer.Serialize(relay, IodineJsonContext.Default.OpenChangeRelay));
    }
}
