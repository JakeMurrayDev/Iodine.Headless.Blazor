using AngleSharp.Dom;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Utilities;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components;

// Two titles are allocation budgets (ADR 16 rule 7), so the class runs in the non-parallel budgets collection (issue 112).
/// <summary>
/// <see cref="FocusManagerBehavior"/> at L2 over the test-only <see cref="TestFocusManaged"/> (design point 6 of the
/// focus-manager track, settled by the orchestrator 2026-10-27): the inside guards' render rule (FLT-DOM-15's C# half),
/// the publication to an enclosing portal (FLT-FOC-18's C# half), the first attach inside a portal after the portal's
/// move, the options sent from the parameter set (design point 1, chosen by the user 2026-10-27), the element targets
/// through the references array (FLT-API-05), the focus-out close routed and answered (FLT-FOC-11) and the close type
/// classified (FLT-FOC-10). The modules are mocked; their behaviour is L3 and L4.
/// </summary>
[Collection(AllocationBudgetsCollection.Name)]
public sealed class FocusManagerBehaviorTests : IDisposable
{
    private const string ModulePath = "./_content/Iodine.Headless.Blazor/js/focus-manager.js";
    private const string PortalModulePath = "./_content/Iodine.Headless.Blazor/js/portal.js";

    private const string FocusOutJson = """
        {"kind":"FocusEvent","type":"focusout","key":null,"code":null,"altKey":false,"ctrlKey":false,
         "metaKey":false,"shiftKey":false,"pointerType":null,"detail":0,"buttons":0,
         "target":{"id":"base-ui-7","tagName":"BUTTON"},"defaultPrevented":false,"timeStamp":12.5}
        """;

    private readonly PopupTestContext test = new();
    private readonly BunitJSModuleInterop module;
    private readonly BunitJSModuleInterop handle;

    public FocusManagerBehaviorTests()
    {
        module = test.Context.JSInterop.SetupModule(ModulePath);
        handle = module.SetupModule("attach", _ => true);
        handle.SetupVoid("update", _ => true).SetVoidResult();
        handle.SetupVoid("dispose", _ => true).SetVoidResult();
        BunitJSModuleInterop portalModule = test.Context.JSInterop.SetupModule(PortalModulePath);
        BunitJSModuleInterop portalHandle = portalModule.SetupModule("attach", _ => true);
        portalHandle.SetupVoid("update", _ => true).SetVoidResult();
        portalHandle.SetupVoid("dispose", _ => true).SetVoidResult();
    }

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Theory(DisplayName = "port: the inside guards render before and after the popup iff the manager is enabled and modal or inside a portal")]
    [Trait("Requirement", "FLT-DOM-15")]
    [Trait("Requirement", "FLT-DOM-13")]
    [InlineData(true, false, false, true)]
    [InlineData(false, false, false, false)]
    [InlineData(false, true, false, true)]
    [InlineData(true, true, false, true)]
    [InlineData(true, false, true, false)]
    [InlineData(false, true, true, false)]
    public void The_inside_guards_render_iff_enabled_and_modal_or_inside_a_portal(bool modal, bool inPortal, bool disabled, bool renders)
    {
        IRenderedComponent<PopupTestHost> cut = test.Render((builder, _) =>
        {
            RenderFragment managed = content =>
            {
                content.OpenComponent<TestFocusManaged>(0);
                content.AddComponentParameter(1, nameof(TestFocusManaged.Modal), modal);
                content.AddComponentParameter(2, nameof(TestFocusManaged.Disabled), disabled);
                content.CloseComponent();
            };
            if (inPortal)
            {
                builder.OpenComponent<TestPopupPortal>(0);
                builder.AddComponentParameter(1, nameof(TestPopupPortal.ChildContent), managed);
                builder.CloseComponent();
            }
            else
            {
                builder.AddContent(2, managed);
            }
        });

        IElement popup = cut.Find("[role=\"dialog\"]");
        IReadOnlyList<IElement> guards = cut.FindAll("[data-base-ui-focus-guard][data-type=\"inside\"]");
        if (!renders)
        {
            Assert.Empty(guards);
            return;
        }

        Assert.Equal(2, guards.Count);
        Assert.Same(guards[0], popup.PreviousElementSibling);
        Assert.Same(guards[1], popup.NextElementSibling);
        foreach (IElement guard in guards)
        {
            Assert.Equal("SPAN", guard.TagName);
            Assert.Equal("0", guard.GetAttribute("tabindex"));
            Assert.Equal("true", guard.GetAttribute("aria-hidden"));
            Assert.Equal(VisuallyHidden.Style, guard.GetAttribute("style"));
        }
    }

    [Fact(DisplayName = "port: an enabled manager inside a portal publishes modal, open and closeOnFocusOut to it, and withdraws when disabled or removed")]
    [Trait("Requirement", "FLT-FOC-18")]
    [Trait("Requirement", "FLT-DOM-14")]
    public async Task An_enabled_manager_inside_a_portal_publishes_to_it_and_withdraws_when_disabled_or_removed()
    {
        IRenderedComponent<PopupTestHost> cut = test.Render(
            (builder, host) =>
            {
                builder.OpenComponent<TestPopupPortal>(0);
                builder.AddComponentParameter(1, nameof(TestPopupPortal.ChildContent), (RenderFragment)(content =>
                {
                    if (host.Get<bool>("rendered"))
                    {
                        content.OpenComponent<TestFocusManaged>(0);
                        content.AddComponentParameter(1, nameof(TestFocusManaged.Modal), host.Get<bool>("modal"));
                        content.AddComponentParameter(2, nameof(TestFocusManaged.Disabled), host.Get<bool>("disabled"));
                        content.CloseComponent();
                    }
                }));
                builder.CloseComponent();
            },
            new() { ["rendered"] = true, ["modal"] = false, ["disabled"] = false });
        PopupPortalContext portal = cut.FindComponent<TestPopupPortal>().Instance.PortalContext;
        PopupTestHost host = cut.Instance;

        cut.WaitForAssertion(() => Assert.Equal(2, cut.FindAll("[data-base-ui-focus-guard][data-type=\"outside\"]").Count));
        Assert.Equal(new PortalFocusPublication(Modal: false, Open: true, CloseOnFocusOut: true), portal.Publication);

        await host.SetAsync("disabled", true);
        Assert.Null(portal.Publication);
        cut.WaitForAssertion(() => Assert.Empty(cut.FindAll("[data-base-ui-focus-guard][data-type=\"outside\"]")));

        await host.SetAsync("modal", true);
        await host.SetAsync("disabled", false);
        Assert.Equal(new PortalFocusPublication(Modal: true, Open: true, CloseOnFocusOut: true), portal.Publication);
        Assert.Empty(cut.FindAll("[data-base-ui-focus-guard][data-type=\"outside\"]"));

        await host.SetAsync("rendered", false);
        Assert.Null(portal.Publication);
    }

    // FLT-DOM-15 (FloatingFocusManager.tsx:1003; M5 track 2): a modal manager over a typeable combobox anchor with initialFocus
    // off renders no inside guards; a non-modal one inside a portal still does, as does a modal one that moves focus.
    [Fact(DisplayName = "port: a modal manager over an untrapped typeable combobox renders no inside guards, and one that moves focus does")]
    [Trait("Requirement", "FLT-DOM-15")]
    public void A_modal_manager_over_an_untrapped_typeable_combobox_renders_no_inside_guards_and_one_that_moves_focus_does()
    {
        IRenderedComponent<TestFocusManaged> untrapped = test.Context.Render<TestFocusManaged>(p => p
            .Add(x => x.Modal, true)
            .Add(x => x.InitialFocus, (FocusTargetValue)false)
            .Add(x => x.TypeableComboboxAnchor, true));
        IRenderedComponent<TestFocusManaged> trapped = test.Context.Render<TestFocusManaged>(p => p
            .Add(x => x.Modal, true)
            .Add(x => x.TypeableComboboxAnchor, true));

        Assert.False(untrapped.Instance.Behavior.RendersInsideGuards);
        Assert.True(trapped.Instance.Behavior.RendersInsideGuards);
    }

    [Fact(DisplayName = "port: the first attach inside a portal waits for the portal's move")]
    [Trait("Requirement", "FLT-FOC-06")]
    public void The_first_attach_inside_a_portal_waits_for_the_portal_s_move()
    {
        PopupPortalContext portal = new();
        IRenderedComponent<PopupTestHost> cut = test.Render((builder, _) =>
        {
            builder.OpenComponent<CascadingValue<PopupPortalContext>>(0);
            builder.AddComponentParameter(1, nameof(CascadingValue<PopupPortalContext>.Value), portal);
            builder.AddComponentParameter(2, nameof(CascadingValue<PopupPortalContext>.IsFixed), true);
            builder.AddComponentParameter(3, nameof(CascadingValue<PopupPortalContext>.ChildContent), (RenderFragment)(content =>
            {
                content.OpenComponent<TestFocusManaged>(0);
                content.CloseComponent();
            }));
            builder.CloseComponent();
        });

        Assert.Empty(module.Invocations["attach"]);

        portal.CompleteMove();

        cut.WaitForAssertion(() => Assert.Single(module.Invocations["attach"]));
        Assert.True(cut.FindComponent<TestFocusManaged>().Instance.Behavior.TwinAttached.IsCompleted);
    }

    [Fact(DisplayName = "port: changed inputs are sent from the parameter set, before the render that applies them, and unchanged inputs send nothing")]
    [Trait("Requirement", "ADR01-commit-path-update")]
    [Trait("Requirement", "FLT-FOC-19")]
    public async Task Changed_inputs_are_sent_from_the_parameter_set_and_unchanged_inputs_send_nothing()
    {
        IRenderedComponent<TestFocusManaged> managed = await RenderAttachedAsync();

        // A render whose parameters changed nothing sends nothing.
        managed.Render();
        Assert.Empty(handle.Invocations["update"]);

        await managed.InvokeAsync(() => managed.Instance.Behavior.SetInputs(managed.Instance.Inputs() with { Disabled = true, SessionToken = "base-ui-9" }));

        // No render ran: the update left from the parameter set itself.
        JSRuntimeInvocation update = Assert.Single(handle.Invocations["update"]);
        Assert.Contains("\"disabled\":true", (string)update.Arguments[0]!, StringComparison.Ordinal);
        Assert.Contains("\"sessionToken\":\"base-ui-9\"", (string)update.Arguments[0]!, StringComparison.Ordinal);

        await managed.InvokeAsync(() => managed.Instance.Behavior.SetInputs(managed.Instance.Inputs() with { Disabled = true, SessionToken = "base-ui-9" }));

        Assert.Single(handle.Invocations["update"]);
    }

    [Fact(DisplayName = "port: element targets cross as references, id targets as ids, and false sends no focus")]
    [Trait("Requirement", "FLT-API-05")]
    [Trait("Requirement", "FLT-KEY-06")]
    public async Task Element_targets_cross_as_references_id_targets_as_ids_and_false_sends_no_focus()
    {
        IRenderedComponent<TestFocusManaged> managed = await RenderAttachedAsync();
        ElementReference initial = new("initial-target");
        ElementReference previous = new("previous-target");
        ElementReference next = new("next-target");
        ElementReference inside = new("inside-target");

        await managed.InvokeAsync(() => managed.Instance.Behavior.SetInputs(managed.Instance.Inputs() with
        {
            InitialFocus = new FocusTargetValue(initial),
            ReturnFocus = new FocusTargetValue("final-target"),
            PreviousFocusableElement = previous,
            NextFocusableElement = next,
            InsideElements = [inside],
        }));
        await managed.InvokeAsync(() => managed.Instance.Behavior.SetInputs(managed.Instance.Inputs() with
        {
            InitialFocus = new FocusTargetValue(false),
            ReturnFocus = new FocusTargetValue(new ElementReference()),
        }));

        IReadOnlyList<JSRuntimeInvocation> updates = handle.Invocations["update"];
        Assert.Equal(2, updates.Count);
        string targets = (string)updates[0].Arguments[0]!;
        Assert.Contains("\"initialFocus\":true,\"initialFocusElement\":0,", targets, StringComparison.Ordinal);
        Assert.Contains("\"returnFocus\":true,\"returnFocusId\":\"final-target\",", targets, StringComparison.Ordinal);
        Assert.Contains("\"previousFocusableElement\":1,\"nextFocusableElement\":2,\"insideElements\":[3],", targets, StringComparison.Ordinal);
        Assert.Equal([initial, previous, next, inside], Assert.IsType<object[]>(updates[0].Arguments[1]));

        // An element the render has not captured yet names nothing: the module takes the default target.
        string fallback = (string)updates[1].Arguments[0]!;
        Assert.Contains("\"initialFocus\":false,", fallback, StringComparison.Ordinal);
        Assert.Contains("\"returnFocus\":true,", fallback, StringComparison.Ordinal);
        Assert.DoesNotContain("\"initialFocusElement\"", fallback, StringComparison.Ordinal);
        Assert.DoesNotContain("\"returnFocusElement\"", fallback, StringComparison.Ordinal);
        Assert.Single(updates[1].Arguments);
    }

    [Fact(DisplayName = "port: a focus-out close request is routed to the popup, and the answered count rises whether or not it closed")]
    [Trait("Requirement", "FLT-FOC-11")]
    public async Task A_focus_out_close_request_is_routed_and_answered_whether_or_not_it_closed()
    {
        List<EventSnapshot> requests = [];
        IRenderedComponent<TestFocusManaged> managed = await RenderAttachedAsync(onFocusOutClose: snapshot =>
        {
            // The consumer cancels: nothing renders.
            requests.Add(snapshot);
            return Task.FromResult(false);
        });
        FocusManagerTwin twin = Twin();

        await managed.InvokeAsync(() => twin.OnFocusOutClose($$"""{"event":{{FocusOutJson}},"interactionType":"keyboard"}"""));
        await managed.InvokeAsync(() => twin.OnFocusOutClose($$"""{"event":{{FocusOutJson}},"interactionType":"keyboard"}"""));

        Assert.Equal(2, requests.Count);
        Assert.Equal("focusout", requests[0].Type);
        Assert.Equal(2, managed.Instance.Behavior.Answered);
        IReadOnlyList<JSRuntimeInvocation> updates = handle.Invocations["update"];
        Assert.Equal(2, updates.Count);
        Assert.Contains("\"answered\":1", (string)updates[0].Arguments[0]!, StringComparison.Ordinal);
        Assert.Contains("\"answered\":2", (string)updates[1].Arguments[0]!, StringComparison.Ordinal);
    }

    // FLT-FOC-06's port note of 2026-12-03 (ADR 04 Amendments 2026-12-03): the module holds an initial focus while its
    // focus-out close awaits C#, and reads the answer against the popup's open state, so a committed close is answered after
    // the update its render sends from the parameter set (on Server, after the batch that closes the popup).
    [Fact(DisplayName = "port: a focus-out close that commits is answered after the update its close render sends")]
    [Trait("Requirement", "FLT-FOC-06")]
    [Trait("Requirement", "FLT-FOC-11")]
    public async Task A_committed_focus_out_close_is_answered_after_the_update_its_render_sends()
    {
        EventSnapshot focusOut = new() { Kind = EventKind.FocusEvent, Type = "focusout" };
        IRenderedComponent<TestFocusManaged>? managed = null;
        managed = await RenderAttachedAsync(onFocusOutClose: _ =>
        {
            // The close's render: the part's parameter set sends the closed inputs before the batch.
            managed!.Instance.Behavior.SetInputs(managed.Instance.Inputs() with { Open = false, CloseEvent = focusOut });
            return Task.FromResult(true);
        });
        FocusManagerTwin twin = Twin();

        await managed.InvokeAsync(() => twin.OnFocusOutClose($$"""{"event":{{FocusOutJson}},"interactionType":"keyboard"}"""));

        Assert.Equal(1, managed.Instance.Behavior.Answered);
        IReadOnlyList<JSRuntimeInvocation> updates = handle.Invocations["update"];
        Assert.Equal(2, updates.Count);
        Assert.Contains("\"closeInteractionType\":", (string)updates[0].Arguments[0]!, StringComparison.Ordinal);
        Assert.DoesNotContain("\"answered\":1", (string)updates[0].Arguments[0]!, StringComparison.Ordinal);
        Assert.Contains("\"answered\":1", (string)updates[1].Arguments[0]!, StringComparison.Ordinal);
    }

    // The review of 2026-12-03, item 4: under render back-pressure on Server the closing batch can come after the answer,
    // so the answer says whether the request closed the popup, from the part's close request.
    [Fact(DisplayName = "port: the answer to a focus-out close says whether the request closed the popup")]
    [Trait("Requirement", "FLT-FOC-06")]
    [Trait("Requirement", "FLT-FOC-11")]
    public async Task The_answer_to_a_focus_out_close_says_whether_it_closed()
    {
        bool close = false;
        IRenderedComponent<TestFocusManaged> managed = await RenderAttachedAsync(onFocusOutClose: _ => Task.FromResult(close));
        FocusManagerTwin twin = Twin();

        await managed.InvokeAsync(() => twin.OnFocusOutClose($$"""{"event":{{FocusOutJson}},"interactionType":"keyboard"}"""));
        close = true;
        await managed.InvokeAsync(() => twin.OnFocusOutClose($$"""{"event":{{FocusOutJson}},"interactionType":"keyboard"}"""));

        IReadOnlyList<JSRuntimeInvocation> updates = handle.Invocations["update"];
        Assert.Equal(2, updates.Count);
        Assert.Contains("\"answered\":1", (string)updates[0].Arguments[0]!, StringComparison.Ordinal);
        Assert.DoesNotContain("\"answeredClose\"", (string)updates[0].Arguments[0]!, StringComparison.Ordinal);
        Assert.Contains("\"answered\":2", (string)updates[1].Arguments[0]!, StringComparison.Ordinal);
        Assert.Contains("\"answeredClose\":true", (string)updates[1].Arguments[0]!, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: the close type is classified when the close commits, from its snapshot and the type the module recorded")]
    [Trait("Requirement", "FLT-FOC-10")]
    public async Task The_close_type_is_classified_when_the_close_commits()
    {
        IRenderedComponent<TestFocusManaged> managed = await RenderAttachedAsync();
        FocusManagerTwin twin = Twin();
        EventSnapshot focusOut = new() { Kind = EventKind.FocusEvent, Type = "focusout" };
        EventSnapshot escape = new() { Kind = EventKind.KeyboardEvent, Type = "keydown", Key = "Escape" };

        twin.OnInteractionTypeChange("""{"type":"touch"}""");
        await managed.InvokeAsync(() => managed.Instance.Behavior.SetInputs(managed.Instance.Inputs() with { Open = false, CloseEvent = focusOut }));
        Assert.Equal(InteractionType.Touch, managed.Instance.Behavior.RecordedInteractionType);

        // A type recorded after the close changes nothing that was sent.
        twin.OnInteractionTypeChange("""{"type":"mouse"}""");
        await managed.InvokeAsync(() => managed.Instance.Behavior.SetInputs(managed.Instance.Inputs() with { Open = false, CloseEvent = focusOut }));
        await managed.InvokeAsync(() => managed.Instance.Behavior.SetInputs(managed.Instance.Inputs() with { Open = false, CloseEvent = escape }));

        IReadOnlyList<JSRuntimeInvocation> updates = handle.Invocations["update"];
        Assert.Equal(2, updates.Count);
        Assert.Contains("\"closeInteractionType\":\"touch\"", (string)updates[0].Arguments[0]!, StringComparison.Ordinal);
        Assert.Contains("\"closeInteractionType\":\"keyboard\"", (string)updates[1].Arguments[0]!, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: setting inputs equal to the current ones allocates nothing")]
    [Trait("Requirement", "ADR16-7")]
    public async Task Setting_inputs_equal_to_the_current_ones_allocates_nothing()
    {
        ElementReference inside = new("inside-target");
        IRenderedComponent<TestFocusManaged> managed = await RenderAttachedAsync();
        FocusManagerInputs first = managed.Instance.Inputs() with
        {
            InitialFocus = new FocusTargetValue("initial-target"),
            ReturnFocus = new FocusTargetValue(inside),
            InsideElements = [inside],
            Relay = new OpenChangeRelay(1, "trigger-press", EventKind.MouseEvent, "click", null, null),
        };
        FocusManagerInputs same = first with { InsideElements = [inside], Relay = first.Relay! with { } };
        await managed.InvokeAsync(() => managed.Instance.Behavior.SetInputs(first));
        FocusManagerBehavior behavior = managed.Instance.Behavior;
        for (int i = 0; i < 20; i++)
        {
            behavior.SetInputs(same);
        }

        long before = GC.GetAllocatedBytesForCurrentThread();
        behavior.SetInputs(same);
        long allocated = GC.GetAllocatedBytesForCurrentThread() - before;

        Assert.Equal(0, allocated);
    }

    // ADR 16 rule 7 (the PopupPortalBehavior precedent, ade21f2): the options are built at attach and when an input
    // changed, never for a render that changed nothing.
    [Fact(DisplayName = "port: a render after attach with unchanged inputs builds no options and allocates nothing")]
    [Trait("Requirement", "ADR16-7")]
    public async Task A_render_after_attach_with_unchanged_inputs_builds_no_options_and_allocates_nothing()
    {
        IRenderedComponent<TestFocusManaged> managed = await RenderAttachedAsync();
        FocusManagerBehavior behavior = managed.Instance.Behavior;
        ElementReference? element = managed.Instance.Element;
        for (int i = 0; i < 20; i++)
        {
            await behavior.AfterRenderAsync(element, null);
        }

        long before = GC.GetAllocatedBytesForCurrentThread();
        Task rendered = behavior.AfterRenderAsync(element, null);
        long allocated = GC.GetAllocatedBytesForCurrentThread() - before;
        await rendered;

        Assert.Empty(handle.Invocations["update"]);
        Assert.Equal(0, allocated);
    }

    // Found at L4 on a cold Server host: a popup closed before its module loaded is gone when `attach` reaches the
    // browser, and the module's JSException would end the circuit from OnAfterRenderAsync (the CollapsiblePanelBehavior
    // precedent).
    [Fact(DisplayName = "port: an attach that fails because the popup left the document before it arrived is dropped, and a later render attaches again")]
    [Trait("Requirement", "FLT-FOC-06")]
    public async Task An_attach_that_fails_because_the_popup_left_is_dropped_and_a_later_render_attaches_again()
    {
        GoneElementRuntime runtime = new();
        await using FocusManagerBehavior behavior = new(runtime, work => work(), _ => Task.FromResult(false), _ => Task.CompletedTask);

        await behavior.AfterRenderAsync(new ElementReference("gone"), null);
        await behavior.AfterRenderAsync(new ElementReference("gone"), null);

        Assert.False(behavior.TwinAttached.IsCompleted);
        Assert.Equal(2, runtime.Attaches);
    }

    // Issue 189 (design point 10-189a (a), chosen by the user 2026-11-30): a close set while the attach is in flight, with its
    // resolved return target, cannot wait for its answer, since on Server the popup's removal can reach the page
    // first and the module returns focus by the attach's options. They go at once to the module's updateByElement, which
    // follows the attach in the circuit's order; the attach's answer then sends nothing more.
#pragma warning disable BL0016 // The calls below go to the test's fake runtime, not to JavaScript.
    [Fact(DisplayName = "port: a close set while the attach is in flight reaches the module at once by element; a change while open waits for the attach's answer")]
    [Trait("Requirement", "FLT-FOC-07")]
    [Trait("Requirement", "FLT-API-05")]
    public async Task Inputs_set_while_the_attach_is_in_flight_reach_the_module_at_once_by_element()
    {
        HeldAttachRuntime runtime = new();
        await using FocusManagerBehavior behavior = new(runtime, work => work(), _ => Task.FromResult(false), _ => Task.CompletedTask);
        ElementReference popup = new("popup");
        ElementReference target = new("final-target");

        behavior.SetInputs(new FocusManagerInputs { Open = true });
        Task attach = behavior.AfterRenderAsync(popup, null);
        object?[]? late;
        int whileOpen;
        try
        {
            behavior.SetInputs(new FocusManagerInputs { Open = true, Modal = true });
            whileOpen = runtime.Late.Count;
            behavior.SetInputs(new FocusManagerInputs { ReturnFocus = new FocusTargetValue(target) });
            late = runtime.Late.SingleOrDefault();
            Assert.False(attach.IsCompleted);
        }
        finally
        {
            // A failed assertion must not leave the behavior's disposal waiting on the held attach.
            runtime.Release();
            await attach;
        }

        Assert.Equal(0, whileOpen);
        Assert.NotNull(late);
        Assert.Equal(popup, late[0]);
        Assert.Contains("\"returnFocus\":true,\"returnFocusElement\":0,", (string)late[1]!, StringComparison.Ordinal);
        Assert.Equal([target], Assert.IsType<object[]>(late[2]));
        Assert.Equal(["popup", "final-target"], Assert.IsType<string?[]>(late[3]));

        Assert.True(behavior.TwinAttached.IsCompleted);
        Assert.Equal(0, runtime.Updates);
    }
#pragma warning restore BL0016

    // The second review of the lost answers, 2026-12-17: the attach imports the module again after its import was lost, with the
    // options it had. A call of another export gave up at the lost import, so what changed meanwhile never reached the module.
#pragma warning disable BL0016
    [Fact(DisplayName = "port: options that changed while the import was lost with the connection reach the module after the attach")]
    [Trait("Requirement", "ADR04-import-per-runtime")]
    public async Task Options_changed_during_a_lost_import_reach_the_module()
    {
        LostImportRuntime runtime = new();
        await using FocusManagerBehavior behavior = new(runtime, static work => work(), static _ => Task.FromResult(false), static _ => Task.CompletedTask);
        behavior.SetInputs(new FocusManagerInputs { Open = true });
        Task attach = behavior.AfterRenderAsync(new ElementReference("popup"), null);
        behavior.SetInputs(new FocusManagerInputs { ReturnFocus = new FocusTargetValue(new ElementReference("final-target")) });

        runtime.LoseImport();

        await attach.WaitAsync(TimeSpan.FromSeconds(5), Xunit.TestContext.Current.CancellationToken);
        await behavior.AfterRenderAsync(new ElementReference("popup"), null);
        Assert.Equal("attach", runtime.Sent.First().Identifier);
        Assert.Contains(runtime.Sent, static call => call.Options.Contains("\"returnFocusElement\":0", StringComparison.Ordinal));
    }

    // The review of the issue 549 fixes, 2026-12-20, finding 6: on Server the watch of decision record 21 proves the import lost and
    // imports again, and the attach and the options sent by element while it was lost both waited for it. They waited on one task,
    // whose second continuation runs on another thread when nothing orders it, so the options could reach the page before the
    // attach, which drops them (issue 189's order).
    [Fact(DisplayName = "port: options that changed while the watch proved the import lost reach the module after the attach")]
    [Trait("Requirement", "ADR04-import-per-runtime")]
    [Trait("Requirement", "ADR21-resend")]
    public async Task Options_changed_during_an_import_the_watch_proved_lost_reach_the_module_after_the_attach()
    {
        ProvenLostImportRuntime runtime = new();
        InteropWatch.StartForTest(runtime, TimeSpan.FromMilliseconds(40));
        await using FocusManagerBehavior behavior = new(runtime, static work => work(), static _ => Task.FromResult(false), static _ => Task.CompletedTask);
        behavior.SetInputs(new FocusManagerInputs { Open = true });
        Task attach = behavior.AfterRenderAsync(new ElementReference("popup"), null);
        behavior.SetInputs(new FocusManagerInputs { ReturnFocus = new FocusTargetValue(new ElementReference("final-target")) });

        await attach.WaitAsync(TimeSpan.FromSeconds(10), Xunit.TestContext.Current.CancellationToken);
        await runtime.Late.WaitAsync(TimeSpan.FromSeconds(10), Xunit.TestContext.Current.CancellationToken);

        Assert.Equal(["attach", "updateByElement"], runtime.Sent.Select(static call => call.Identifier));
        Assert.Contains("\"returnFocusElement\":0", runtime.Sent.Last().Options, StringComparison.Ordinal);
    }

    // ADR 04 Amendments 2026-12-24, "the trigger of a popup closed before its focus manager attached". A Dialog names its trigger only while it is
    // mounted, and the module answers once it has loaded: the focus went to nothing.
    [Theory(DisplayName = "port: a popup closed and unmounted before its attach returns the focus to the trigger that opened it")]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("Requirement", "FLT-FOC-07")]
    public async Task An_unattached_close_names_the_trigger_that_opened_the_popup(bool attachFails)
    {
        LateModuleRuntime runtime = new();
        await using FocusManagerBehavior behavior = new(runtime, static work => work(), static _ => Task.FromResult(false), static _ => Task.CompletedTask);
        behavior.SetInputs(new FocusManagerInputs { Open = true, DomReferenceId = "trigger" });
        behavior.Prepare(new ElementReference("popup"), null);
        Task attach = attachFails ? behavior.AfterRenderAsync(new ElementReference("popup"), null) : Task.CompletedTask;
        behavior.SetInputs(new FocusManagerInputs { DomReferenceId = "trigger" });
        behavior.SetInputs(new FocusManagerInputs { Disabled = true });
        runtime.Load();
        await attach;
        await behavior.DisposeAsync();

        string returned = Assert.Single(runtime.Sent, static call => string.Equals(call.Identifier, "returnFocus", StringComparison.Ordinal)).Options;
        Assert.Contains("\"domReferenceId\":\"trigger\"", returned, StringComparison.Ordinal);
    }

    // ADR 04 Amendments 2026-12-30, "a Close pressed before the popup's focus manager came". Base UI's effect returns the focus as it is cleaned
    // up, also where the application takes the popup away while it is open: a dialog under an `@if`, whose Close ends it.
    [Theory(DisplayName = "port: a shown popup the application removes while it is open, before its focus manager attached, returns the focus, and names its element")]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("Requirement", "FLT-FOC-07")]
    public async Task An_unattached_popup_removed_while_open_returns_the_focus(bool loaded)
    {
        LateModuleRuntime runtime = new();
        PopupPortalContext portal = new();
        FocusManagerBehavior behavior = new(runtime, static work => work(), static _ => Task.FromResult(false), static _ => Task.CompletedTask) { Portal = portal };
        behavior.SetInputs(new FocusManagerInputs { Open = true, DomReferenceId = "trigger" });
        behavior.Prepare(new ElementReference("popup"), null);
        Task attach = behavior.AfterRenderAsync(new ElementReference("popup"), null);
        if (loaded)
        {
            runtime.Load();
        }

        await behavior.DisposeAsync();
        runtime.Load();
        portal.CompleteMove();
        await attach;

        (string identifier, string options) = Assert.Single(runtime.Sent);
        Assert.Equal("returnFocus", identifier);
        Assert.Contains("\"domReferenceId\":\"trigger\"", options, StringComparison.Ordinal);
        Assert.Equal(["popup"], Assert.IsType<string?[]>(runtime.Captured));
    }

    // ADR 04 Amendments 2026-12-30, "a page that is only prerendered asks for no script". Menu, Popover and Select attach nothing to a popup whose
    // element a render function gives, but the page shows it.
    [Theory(DisplayName = "port: a popup without an element reference returns the focus as it closes and goes, once a render has reached the page")]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    [Trait("Requirement", "FLT-FOC-07")]
    public async Task A_popup_without_an_element_returns_the_focus_once_a_render_reached_the_page(bool reached, bool closes)
    {
        LateModuleRuntime runtime = new();
        FocusManagerBehavior behavior = new(runtime, static work => work(), static _ => Task.FromResult(false), static _ => Task.CompletedTask);
        behavior.SetInputs(new FocusManagerInputs { Open = true, DomReferenceId = "trigger" });
        if (reached)
        {
            behavior.Prepare(null, null);
        }

        Assert.Empty(runtime.Imports);
        if (closes)
        {
            behavior.SetInputs(new FocusManagerInputs { DomReferenceId = "trigger" });
        }

        await behavior.DisposeAsync();
        runtime.Load();

        Assert.Equal(reached ? ["returnFocus"] : [], runtime.Sent.Select(static call => call.Identifier));
        Assert.Equal(reached ? 1 : 0, runtime.Imports.Count);
    }

    [Theory(DisplayName = "port: a popup that was never shown, or that the pointer left before its focus manager attached, returns no focus")]
    [InlineData(false)]
    [InlineData(true)]
    [Trait("Requirement", "FLT-FOC-07")]
    [Trait("Coverage", "release-readiness")]
    public async Task An_unattached_popup_never_shown_or_left_by_the_pointer_returns_no_focus(bool shown)
    {
        LateModuleRuntime runtime = new();
        FocusManagerBehavior behavior = new(runtime, static work => work(), static _ => Task.FromResult(false), static _ => Task.CompletedTask);
        behavior.SetInputs(new FocusManagerInputs { Open = shown, DomReferenceId = "trigger" });
        behavior.SetInputs(new FocusManagerInputs { DomReferenceId = "trigger", CloseEvent = shown ? new EventSnapshot { Type = "mouseleave" } : null });
        runtime.Load();
        await behavior.DisposeAsync();

        Assert.Empty(runtime.Sent);
    }

    // Holds the import until the module has loaded; the popup has left the document by then.
    private sealed class LateModuleRuntime : IJSRuntime, IJSObjectReference
    {
        private readonly TaskCompletionSource loaded = new();

        public List<(string Identifier, string Options)> Sent { get; } = [];

        // The capture ids the last call named, the popup's first.
        public string?[]? Captured { get; private set; }

        public List<string> Imports { get; } = [];

        public void Load() => loaded.TrySetResult();

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public async ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            Imports.Add(identifier);
            await loaded.Task;
            return string.Equals(identifier, "import", StringComparison.Ordinal) ? (TValue)(object)this : default!;
        }

        ValueTask<TValue> IJSObjectReference.InvokeAsync<TValue>(string identifier, object?[]? args) => Module<TValue>(identifier, args);

        ValueTask<TValue> IJSObjectReference.InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => Module<TValue>(identifier, args);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        private ValueTask<TValue> Module<TValue>(string identifier, object?[]? args)
        {
            Sent.Add((identifier, string.Join(' ', args?.OfType<string>() ?? [])));
            Captured = args?.OfType<string?[]>().LastOrDefault();
            return string.Equals(identifier, "attach", StringComparison.Ordinal) ? ValueTask.FromException<TValue>(new JSException("The element is gone.")) : ValueTask.FromResult(default(TValue)!);
        }
    }

    // Loses the first import with the connection: it is never answered, and the watch's question, which the page answers, proves
    // it lost (decision record 21).
    private sealed class ProvenLostImportRuntime : IJSRuntime, IJSObjectReference
    {
        private readonly TaskCompletionSource late = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int imports;

        public System.Collections.Concurrent.ConcurrentQueue<(string Identifier, string Options)> Sent { get; } = new();

        public Task Late => late.Task;

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            if (string.Equals(identifier, "import", StringComparison.Ordinal) && Interlocked.Increment(ref imports) == 1)
            {
                TaskCompletionSource<TValue> lost = new(TaskCreationOptions.RunContinuationsAsynchronously);
                cancellationToken.Register(() => lost.TrySetCanceled(cancellationToken));
                return new ValueTask<TValue>(lost.Task);
            }

            return string.Equals(identifier, "import", StringComparison.Ordinal) ? ValueTask.FromResult((TValue)(object)this) : ValueTask.FromResult(default(TValue)!);
        }

        ValueTask<TValue> IJSObjectReference.InvokeAsync<TValue>(string identifier, object?[]? args) => Module<TValue>(identifier, args);

        ValueTask<TValue> IJSObjectReference.InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => Module<TValue>(identifier, args);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        private ValueTask<TValue> Module<TValue>(string identifier, object?[]? args)
        {
            Sent.Enqueue((identifier, string.Join(' ', args?.OfType<string>() ?? [])));
            if (string.Equals(identifier, "updateByElement", StringComparison.Ordinal))
            {
                late.TrySetResult();
            }

            return string.Equals(identifier, "attach", StringComparison.Ordinal) ? ValueTask.FromResult((TValue)(object)this) : ValueTask.FromResult(default(TValue)!);
        }
    }

    // Loses the first import: the interop cancels it once its time limit has passed, as for a circuit whose watch gave up
    // (decision record 21).
    private sealed class LostImportRuntime : IJSRuntime, IJSObjectReference
    {
        private readonly TaskCompletionSource<IJSObjectReference> lost = new();
        private int imports;

        public System.Collections.Concurrent.ConcurrentQueue<(string Identifier, string Options)> Sent { get; } = new();

        public void LoseImport() => lost.SetCanceled(CancellationToken.None);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => Answer<TValue>(identifier, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => Answer<TValue>(identifier, args);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        private async ValueTask<TValue> Answer<TValue>(string identifier, object?[]? args)
        {
            if (string.Equals(identifier, "import", StringComparison.Ordinal))
            {
                return ++imports == 1 ? (TValue)await lost.Task : (TValue)(object)this;
            }

            Sent.Enqueue((identifier, string.Join(' ', args?.OfType<string>() ?? [])));
            return string.Equals(identifier, "attach", StringComparison.Ordinal) ? (TValue)(object)this : default!;
        }
    }
#pragma warning restore BL0016

    private async Task<IRenderedComponent<TestFocusManaged>> RenderAttachedAsync(Func<EventSnapshot, Task<bool>>? onFocusOutClose = null)
    {
        IRenderedComponent<TestFocusManaged> managed = test.Context.Render<TestFocusManaged>(p => p.Add(x => x.OnFocusOutClose, onFocusOutClose));
        await managed.Instance.Behavior.TwinAttached;
        Assert.Single(module.Invocations["attach"]);
        return managed;
    }

    /// <summary>A runtime whose module's <c>attach</c> fails as the module does for an element no longer in the document.</summary>
    /// <remarks>BL0016 asks callers of JS interop to guard the call; this is the runtime itself, which only answers.</remarks>
#pragma warning disable BL0016
    private sealed class GoneElementRuntime : IJSRuntime, IJSObjectReference
    {
        public int Attaches { get; private set; }

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => Answer<TValue>(identifier);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => Answer<TValue>(identifier);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        private ValueTask<TValue> Answer<TValue>(string identifier)
        {
            if (identifier == "import")
            {
                return ValueTask.FromResult((TValue)(object)this);
            }

            Attaches++;
            return ValueTask.FromException<TValue>(new JSException("Iodine: no element for the reference"));
        }
    }
#pragma warning restore BL0016

    /// <summary>A runtime whose module's <c>attach</c> answers only on <see cref="Release"/>, recording its other calls.</summary>
    /// <remarks>BL0016 asks callers of JS interop to guard the call; this is the runtime itself, which only answers.</remarks>
#pragma warning disable BL0016
    private sealed class HeldAttachRuntime : IJSRuntime, IJSObjectReference
    {
        private readonly TaskCompletionSource<IJSObjectReference> attach = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public List<object?[]> Late { get; } = [];

        public int Updates { get; private set; }

        public void Release() => attach.TrySetResult(new Handle(this));

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => Answer<TValue>(identifier, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => Answer<TValue>(identifier, args);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        private static async ValueTask<TValue> Later<TValue>(Task<IJSObjectReference> pending) => (TValue)(object)await pending;

        private ValueTask<TValue> Answer<TValue>(string identifier, object?[]? args)
        {
            switch (identifier)
            {
                case "import":
                    return ValueTask.FromResult((TValue)(object)this);
                case "attach":
                    return Later<TValue>(attach.Task);
                default:
                    if (identifier == "updateByElement")
                    {
                        Late.Add(args!);
                    }

                    return ValueTask.FromResult(default(TValue)!);
            }
        }

        private sealed class Handle(HeldAttachRuntime runtime) : IJSObjectReference
        {
            public ValueTask DisposeAsync() => ValueTask.CompletedTask;

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args)
            {
                if (identifier == "update")
                {
                    runtime.Updates++;
                }

                return ValueTask.FromResult(default(TValue)!);
            }

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => InvokeAsync<TValue>(identifier, args);
        }
    }
#pragma warning restore BL0016

    private FocusManagerTwin Twin() =>
        Assert.IsType<DotNetObjectReference<FocusManagerTwin>>(Assert.Single(module.Invocations["attach"]).Arguments[2]).Value;
}
