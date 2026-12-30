using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components.Interop;

/// <summary>
/// Twin contract tests of the <c>combobox</c> module (ADR 06 §1, L2; ADR 04 Amendments 2026-11-03 (4)): bUnit's JS interop
/// mock records every field C# sends on <c>attach</c> and <c>update</c>, and the tests drive <see cref="ComboboxTwin"/>'s
/// <c>[JSInvokable]</c> callbacks and its <c>clear</c> and <c>remove</c> decision points.
/// </summary>
public sealed class ComboboxTwinContractTests
{
    private const string ModulePath = "./_content/Iodine.Headless.Blazor/js/combobox.js";

    private const string KeyJson = """
        {"kind":"KeyboardEvent","type":"keydown","key":"Escape","code":"Escape","altKey":false,"ctrlKey":false,
         "metaKey":false,"shiftKey":false,"pointerType":null,"detail":0,"buttons":0,
         "target":{"id":"base-ui-3","tagName":"INPUT"},"defaultPrevented":false,"timeStamp":2.5}
        """;

    [Fact]
    [Trait("Verifies", "ADR06-3")]
    [Trait("Requirement", "CMB-EDGE-07")]
    public async Task Attach_imports_the_combobox_module_and_sends_every_field_on_attach_and_update()
    {
        using BunitContext context = new();
        BunitJSModuleInterop module = context.JSInterop.SetupModule(ModulePath);
        BunitJSModuleInterop handle = module.SetupModule("attach", _ => true);
        handle.SetupVoid("update", _ => true).SetVoidResult();
        handle.SetupVoid("dispose", _ => true).SetVoidResult();
        await using ComboboxTwin twin = new(context.JSInterop.JSRuntime);

        TwinHandle<ComboboxOptions> attached = await twin.AttachAsync("base-ui-1", new ComboboxOptions());

        // CMB-EDGE-07 restated (twin attach idempotency): a repeated attach of the same element is a no-op.
        Assert.Same(attached, await twin.AttachAsync("base-ui-1", new ComboboxOptions { Open = true }));
        await attached.UpdateAsync(new ComboboxOptions
        {
            Part = ComboboxTwin.InputPart,
            InsidePopup = true,
            Inline = true,
            Disabled = true,
            ReadOnly = true,
            Multiple = true,
            HasValue = true,
            Virtualized = true,
            ChipsId = "c",
            ListId = "l",
            PopupId = "p",
            Value = "v",
            ValueRevision = 3,
            InputAck = 5,
            KeyAck = 6,
            Selection = "none",
            AutoHighlight = "always",
            Highlighted = 1,
            Open = true,
            Mounted = true,
            Rtl = true,
            InputId = "i",
            TouchOpened = true,
            ChipIds = ["a", "b"],
            DismissId = "d",
            SubmitRevision = 4,
            SubmitFormElement = 0,
            DecidesKeyDown = true,
            DecidesPress = true,
            FocusOnAttach = true,
        });
        await attached.DisposeAsync();
        await attached.DisposeAsync();

        JSRuntimeInvocation attach = Assert.Single(module.Invocations["attach"]);
        Assert.Equal("base-ui-1", attach.Arguments[0]);
        Assert.Equal(
            """{"part":"input","insidePopup":false,"inline":false,"disabled":false,"readOnly":false,"multiple":false,"hasValue":false,"virtualized":false,"valueRevision":0,"open":false,"mounted":false,"rtl":false,"touchOpened":false,"decidesKeyDown":false,"decidesPress":false,"focusOnAttach":false}""",
            attach.Arguments[1]);
        Assert.IsType<DotNetObjectReference<ComboboxTwin>>(attach.Arguments[2]);
        JSRuntimeInvocation update = Assert.Single(handle.Invocations["update"]);
        Assert.Equal(
            """{"part":"input","insidePopup":true,"inline":true,"disabled":true,"readOnly":true,"multiple":true,"hasValue":true,"virtualized":true,"chipsId":"c","listId":"l","popupId":"p","value":"v","valueRevision":3,"inputAck":5,"keyAck":6,"selection":"none","autoHighlight":"always","highlighted":1,"open":true,"mounted":true,"rtl":true,"inputId":"i","touchOpened":true,"chipIds":["a","b"],"dismissId":"d","submitRevision":4,"submitFormElement":0,"decidesKeyDown":true,"decidesPress":true,"focusOnAttach":true}""",
            update.Arguments[0]);
        Assert.Single(handle.Invocations["dispose"]);
    }

    [Fact]
    [Trait("Verifies", "ADR06-3")]
    [Trait("Requirement", "CMB-KEY-17")]
    [Trait("Requirement", "CMB-KEY-05")]
    [Trait("Requirement", "CMB-KEY-04")]
    [Trait("Requirement", "CMB-PTR-05")]
    public async Task The_reports_raise_their_events_with_the_parsed_payloads()
    {
        using BunitContext context = new();
        await using ComboboxTwin twin = new(context.JSInterop.JSRuntime);
        List<string> received = [];
        twin.InputChanged += change => received.Add($"input:{change.Text}:{change.Typed}:{change.Composing}:{change.Seq}:{change.CompositionEnd}:{change.Acted}:{change.Closed}");
        twin.ClearRequested += request => received.Add($"clear:{request.Event.Key}:{request.PendingOpen}:{request.Number}:{request.Text}");
        twin.RemoveRequested += request => received.Add($"remove:{request.ChipId}:{request.Number}");
        twin.OpenCanceled += snapshot => received.Add($"cancel:{snapshot.Type}");
        twin.DismissPressed += snapshot => received.Add($"dismiss:{snapshot.Type}");
        twin.SelectionEventReported += (snapshot, kept) => received.Add($"selection:{snapshot?.Key}:{kept}");
        twin.EnterKept += number => received.Add($"kept:{number}");
        twin.EnterCloseRequested += (snapshot, number) => received.Add($"enter:{snapshot.Key}:{number}");
        twin.EnterRan += number => received.Add($"ran:{number}");
        twin.KeysWaiting += (number, text) => received.Add($"wait:{number}:{text}");
        twin.InputPressed += snapshot => received.Add($"press:{snapshot.Type}");
        twin.OpenRequested += snapshot => received.Add($"open:{snapshot.Key}");
        twin.ItemLinkPressed += href => received.Add($"link:{href ?? "end"}");
        twin.ItemPressed += (id, number) => received.Add($"item:{id}:{number}");
        twin.ItemPressEnded += (id, number, changed) => received.Add($"item end:{id ?? "browser"}:{number}:{changed}");
        twin.KeyHandled += snapshot => received.Add($"key:{snapshot.Key}");
        twin.Blurred += snapshot => received.Add($"blur:{snapshot.Type}");

        twin.OnInputChange($$"""{"text":"ab","typed":true,"composing":false,"event":{{KeyJson}}}""");
        twin.OnInputChange($$"""{"text":"abc","typed":true,"composing":false,"seq":7,"compositionEnd":true,"event":{{KeyJson}}}""");
        twin.OnInputChange($$"""{"text":"abc","typed":true,"composing":false,"seq":7,"acted":true,"closed":true,"event":{{KeyJson}}}""");
        twin.OnClear($$"""{"event":{{KeyJson}}}""");
        twin.OnClear($$"""{"pendingOpen":true,"event":{{KeyJson}},"number":5,"text":7}""");
        twin.OnRemove($$"""{"chipId":"chip-b","event":{{KeyJson}},"number":8}""");
        twin.OnCancelOpen(KeyJson);
        twin.OnDismiss(KeyJson);
        twin.OnEnterKept("""{"event":null,"number":2}""");
        twin.OnSelectionEvent($$"""{"event":{{KeyJson}},"kept":2}""");
        twin.OnSelectionEvent("""{"event":null,"number":3}""");
        twin.OnEnterClose($$"""{"event":{{KeyJson}}}""");
        twin.OnEnterClose($$"""{"event":{{KeyJson}},"number":4}""");
        twin.OnKeysWait("""{"event":null,"number":6,"text":5}""");
        twin.OnInputPress(KeyJson);
        twin.OnOpenRequest(KeyJson);
        twin.OnItemLinkPress("""{"href":"#a"}""");
        twin.OnItemLinkPress("""{"href":null}""");
        twin.OnItemPress("{\"id\":\"item-2\",\"number\":3}");
        twin.OnItemPressEnd("{\"id\":null,\"number\":3,\"changed\":true}");
        twin.OnItemPressEnd("{\"id\":\"item-1\",\"number\":3,\"changed\":false}");
        twin.OnKeyHandled(KeyJson);
        twin.OnBlur(KeyJson);

        Assert.Equal(["input:ab:True:False:0:False:False:False", "input:abc:True:False:7:True:False:False", "input:abc:True:False:7:False:True:True", "clear:Escape:False:0:0", "clear:Escape:True:5:7", "remove:chip-b:8", "cancel:keydown", "dismiss:keydown", "kept:2", "selection:Escape:2", "selection::0", "ran:3", "enter:Escape:0", "enter:Escape:4", "wait:6:5", "press:keydown", "open:Escape", "link:#a", "link:end", "item:item-2:3", "item end:browser:3:True", "item end:item-1:3:False", "key:Escape", "blur:keydown"], received);
    }

    // ADR 04 Amendments 2026-11-11 (the Chip's consumer handlers, option (a) settled by the orchestrator 2026-11-11): a Chip with
    // a consumer onkeydown or onmousedown attaches the `chip` part, which asks `navigate` and `press` and, on Server, reports the
    // event so C# runs the handler.
    [Fact]
    [Trait("Verifies", "ADR06-3")]
    [Trait("Requirement", "CMB-KEY-10")]
    [Trait("Requirement", "CMB-PTR-08")]
    public async Task The_chip_part_reports_its_event_and_its_points_ask_the_decider()
    {
        using BunitContext context = new();
        await using ComboboxTwin twin = new(context.JSInterop.JSRuntime);
        List<string> received = [];
        twin.ChipEventReported += snapshot => received.Add($"chip:{snapshot.Type}:{snapshot.Key}");
        twin.Decider = (point, snapshot) =>
        {
            received.Add($"decide:{point}:{snapshot.Key}");
            return DecisionPolicy.Stop;
        };

        twin.OnChipEvent(KeyJson);
        string verdict = twin.Decide(ComboboxTwin.NavigatePoint, KeyJson);

        Assert.Equal("chip", ComboboxTwin.ChipPart);
        Assert.Equal("stop", verdict);
        Assert.Equal(["chip:keydown:Escape", "decide:navigate:Escape"], received);
    }

    [Fact]
    [Trait("Verifies", "ADR06-3")]
    [Trait("Requirement", "CMB-KEY-05")]
    [Trait("Requirement", "CMB-EVT-09")]
    public async Task The_clear_and_remove_points_ask_the_decider_and_run_without_one()
    {
        using BunitContext context = new();
        await using ComboboxTwin twin = new(context.JSInterop.JSRuntime);
        Assert.Equal("run", twin.Decide(ComboboxTwin.ClearPoint, KeyJson));
        List<string> asked = [];
        twin.Decider = (point, snapshot) =>
        {
            asked.Add(point + ":" + snapshot.Key);
            return DecisionPolicy.Stop;
        };

        Assert.Equal("stop", twin.Decide(ComboboxTwin.ClearPoint, KeyJson));
        Assert.Equal("stop", twin.Decide(ComboboxTwin.RemovePoint, KeyJson));
        Assert.Equal(["clear:Escape", "remove:Escape"], asked);
    }

    // ADR 04 Amendments 2026-11-10 (design point 6, chosen by the user): the consumer's onKeyDown veto on the Input and
    // onMouseDown veto on the Chips and the InputGroup, falling back to `run`.
    [Fact]
    [Trait("Verifies", "ADR06-3")]
    [Trait("Requirement", "CMB-PTR-08")]
    public async Task The_navigate_and_press_points_ask_the_decider_and_run_without_one()
    {
        using BunitContext context = new();
        await using ComboboxTwin twin = new(context.JSInterop.JSRuntime);
        Assert.Equal("navigate", ComboboxTwin.NavigatePoint);
        Assert.Equal("press", ComboboxTwin.PressPoint);
        Assert.Equal("run", twin.Decide(ComboboxTwin.NavigatePoint, KeyJson));
        Assert.Equal("run", twin.Decide(ComboboxTwin.PressPoint, KeyJson));
        List<string> asked = [];
        twin.Decider = (point, snapshot) =>
        {
            asked.Add(point + ":" + snapshot.Type);
            return DecisionPolicy.Stop;
        };

        Assert.Equal("stop", twin.Decide(ComboboxTwin.NavigatePoint, KeyJson));
        Assert.Equal("stop", twin.Decide(ComboboxTwin.PressPoint, KeyJson));
        Assert.Equal(["navigate:keydown", "press:keydown"], asked);
    }
}
