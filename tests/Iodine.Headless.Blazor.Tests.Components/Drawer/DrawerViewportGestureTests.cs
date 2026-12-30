using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components;

// M6 track 8b (issue 279), slice 1: the C# half of the Viewport's dismiss gesture. The `drawer` module's handle on the
// Viewport, the Popup and Backdrop elements it is handed, C#'s mirror of data-swiping, and the close a swipe release
// requests (DRW-PTR-01, PTR-14; DOM-07; design point 10 (a), chosen by the user 2026-11-19). The gesture itself is the
// module's (js/drawer.test.ts at L3, tests/browser/drawer.spec.ts at L4).
public sealed class DrawerViewportGestureTests : IDisposable
{
    private const string ReleaseJson = """
        {"kind":"PointerEvent","type":"pointerup","key":null,"code":null,"altKey":false,"ctrlKey":false,
         "metaKey":false,"shiftKey":false,"pointerType":"mouse","detail":0,"buttons":0,
         "target":{"id":"base-ui-7","tagName":"DIV"},"defaultPrevented":false,"timeStamp":3.5}
        """;

    private readonly DialogTestContext test = new();
    private readonly BunitJSModuleInterop drawerModule;
    private readonly BunitJSModuleInterop drawerHandle;
    private readonly List<(bool Open, EventReason Reason)> changes = [];
    private readonly List<(SnapPointValue? Value, EventReason Reason)> snapChanges = [];
    private bool cancelClose;
    private bool cancelSnap;
    private bool throwOnChange;

    public DrawerViewportGestureTests()
    {
        drawerModule = test.Context.JSInterop.SetupModule("./_content/Iodine.Headless.Blazor/js/drawer.js");
        drawerHandle = drawerModule.SetupModule("attach", _ => true);
        drawerHandle.SetupVoid("update", _ => true).SetVoidResult();
        drawerHandle.SetupVoid("dispose", _ => true).SetVoidResult();
    }

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "port: the viewport attaches the drawer module with the popup and backdrop elements and the root's state")]
    [Trait("Requirement", "DRW-PTR-01")]
    public void The_viewport_attaches_the_drawer_module()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer());

        cut.WaitForAssertion(() =>
        {
            JSRuntimeInvocation attach = Assert.Single(ViewportAttaches());
            Assert.Equal(cut.Find("[data-testid=viewport]").GetAttribute("id") ?? string.Empty, attach.Arguments[0] as string ?? string.Empty);
            string options = LastOptions();
            Assert.Contains("\"role\":\"viewport\"", options, StringComparison.Ordinal);
            Assert.Contains("\"open\":true", options, StringComparison.Ordinal);
            Assert.Contains("\"mounted\":true", options, StringComparison.Ordinal);
            Assert.Contains("\"swipeDirection\":\"down\"", options, StringComparison.Ordinal);
            Assert.Contains("\"popup\":", options, StringComparison.Ordinal);
            Assert.Contains("\"backdrop\":", options, StringComparison.Ordinal);
        });
    }

    [Fact(DisplayName = "port: a dismiss report closes the drawer with reason swipe and answers the request in the next update")]
    [Trait("Requirement", "DRW-PTR-14")]
    public async Task A_dismiss_report_closes_the_drawer_and_answers_it()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer());
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));

        await cut.InvokeAsync(() => Twin().OnDismissRequest($$"""{"request":1,"event":{{ReleaseJson}}}"""));

        Assert.Equal([(false, EventReason.Swipe)], changes);
        cut.WaitForAssertion(() => Assert.Contains("\"answeredDismiss\":1", LastOptions(), StringComparison.Ordinal));
    }

    [Fact(DisplayName = "port: a canceled dismiss report keeps the drawer open and still answers the request")]
    [Trait("Requirement", "DRW-PTR-14")]
    public async Task A_canceled_dismiss_report_answers_the_request()
    {
        cancelClose = true;
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer());
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));

        await cut.InvokeAsync(() => Twin().OnDismissRequest($$"""{"request":1,"event":{{ReleaseJson}}}"""));

        cut.WaitForAssertion(() =>
        {
            string options = LastOptions();
            Assert.Contains("\"answeredDismiss\":1", options, StringComparison.Ordinal);
            Assert.Contains("\"open\":true", options, StringComparison.Ordinal);
        });
    }

    [Fact(DisplayName = "port: the dismiss point closes the drawer inside the dispatch, and answers stop when the close is canceled")]
    [Trait("Requirement", "DRW-PTR-14")]
    public async Task The_dismiss_point_closes_the_drawer_inside_the_dispatch()
    {
        cancelClose = true;
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer());
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));

        string canceled = await cut.InvokeAsync(() => Twin().Decide(DrawerTwin.DismissPoint, ReleaseJson));
        Assert.Equal("stop", canceled);

        cancelClose = false;
        string accepted = await cut.InvokeAsync(() => Twin().Decide(DrawerTwin.DismissPoint, ReleaseJson));
        Assert.Equal("run", accepted);
        Assert.Equal([(false, EventReason.Swipe), (false, EventReason.Swipe)], changes);

        // Only the accepted release counts: the module numbers the dismissals it did not roll back.
        cut.WaitForAssertion(() => Assert.Contains("\"answeredDismiss\":1", LastOptions(), StringComparison.Ordinal));
    }

    // Found by the L4 title "does not dismiss a controlled drawer via swipe when open is always true" on WebAssembly
    // (2026-11-19): an answer sent inside the dispatch reaches the module before it numbers the dismissal, so the module
    // ignores it, and a controlled drawer that stays open sends no later update to roll the dismissal back.
    [Fact(DisplayName = "port: the dismiss point's answer reaches the module only after the dispatch returns")]
    [Trait("Requirement", "DRW-PTR-15")]
    public async Task The_dismiss_point_answer_follows_the_dispatch()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer());
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));
        int before = ViewportUpdates().Count;

        int during = await cut.InvokeAsync(() =>
        {
            Assert.Equal("run", Twin().Decide(DrawerTwin.DismissPoint, ReleaseJson));
            return ViewportUpdates().Count;
        });

        Assert.Equal(before, during);
        cut.WaitForAssertion(() => Assert.Contains("\"answeredDismiss\":1", LastOptions(), StringComparison.Ordinal));
    }

    // The Backdrop's data-swiping is the module's write alone: Base UI's Backdrop state has no swiping field.
    [Fact(DisplayName = "port: a swiping report marks the popup's state as swiping")]
    [Trait("Requirement", "DRW-DOM-07")]
    public async Task A_swiping_report_marks_the_states_as_swiping()
    {
        DrawerPopupState? popupState = null;
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer(popupClass: state => { popupState = state; return null; }));
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));

        await cut.InvokeAsync(() => Twin().OnSwipingChange("""{"swiping":true}"""));
        cut.WaitForAssertion(() => Assert.True(popupState?.Swiping));

        await cut.InvokeAsync(() => Twin().OnSwipingChange("""{"swiping":false}"""));
        cut.WaitForAssertion(() => Assert.False(popupState?.Swiping));
    }

    // Slice 3 (2026-11-20): the C# half of the snap points. The module resolves and releases them (js/drawer.snap.test.ts);
    // C# sends the list, the active value and the flag, and applies the module's requests (DRW-PTR-11, STA-03).
    [Fact(DisplayName = "port: the viewport sends the snap points, the active snap point and the sequential flag to the module")]
    [Trait("Requirement", "DRW-PTR-11")]
    public void The_viewport_sends_the_snap_points()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer(snapPoints: [0.5, "200px"], defaultSnapPoint: "200px", sequential: true));

        cut.WaitForAssertion(() =>
        {
            string options = LastOptions();
            Assert.Contains("\"snapPoints\":[0.5,\"200px\"]", options, StringComparison.Ordinal);
            Assert.Contains("\"activeSnapPoint\":\"200px\"", options, StringComparison.Ordinal);
            Assert.Contains("\"snapToSequentialPoints\":true", options, StringComparison.Ordinal);
        });
    }

    // Issue 550: the module sends a request again when the connection took it or the answer to its call; it is made once.
    [Fact(DisplayName = "port: a snap point request the module sends again is made once")]
    [Trait("Requirement", "DRW-PTR-11")]
    public async Task A_snap_point_request_the_module_sends_again_is_made_once()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer(snapPoints: [0.5, "200px"], defaultSnapPoint: "200px"));
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));

        foreach (string request in new[] { """{"request":1,"index":0""", """{"request":1,"index":0""", """{"request":2,"index":1""", """{"request":1,"index":0""" })
        {
            await cut.InvokeAsync(() => Twin().OnSnapPointRequest($$"""{{request}},"event":{{ReleaseJson}}}"""));
        }

        Assert.Equal([((SnapPointValue?)0.5, EventReason.Swipe), ((SnapPointValue?)"200px", EventReason.Swipe)], snapChanges);
    }

    [Fact(DisplayName = "port: a snap point report selects the indexed snap point with reason swipe and answers it in the next update")]
    [Trait("Requirement", "DRW-PTR-11")]
    public async Task A_snap_point_report_selects_the_snap_point_and_answers_it()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer(snapPoints: [0.5, "200px"], defaultSnapPoint: "200px"));
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));

        await cut.InvokeAsync(() => Twin().OnSnapPointRequest($$"""{"request":1,"index":0,"event":{{ReleaseJson}}}"""));
        Assert.Equal([((SnapPointValue?)0.5, EventReason.Swipe)], snapChanges);
        cut.WaitForAssertion(() =>
        {
            string options = LastOptions();
            Assert.Contains("\"answeredSnap\":1", options, StringComparison.Ordinal);
            Assert.Contains("\"activeSnapPoint\":0.5", options, StringComparison.Ordinal);
        });

        await cut.InvokeAsync(() => Twin().OnSnapPointRequest($$"""{"request":2,"index":null,"event":{{ReleaseJson}}}"""));
        Assert.Equal(((SnapPointValue?)null, EventReason.Swipe), snapChanges[^1]);
        cut.WaitForAssertion(() => Assert.Contains("\"answeredSnap\":2", LastOptions(), StringComparison.Ordinal));
    }

    [Fact(DisplayName = "port: the snap-point point requests the indexed snap point inside the dispatch, and answers stop when it is canceled")]
    [Trait("Requirement", "DRW-PTR-11")]
    public async Task The_snap_point_point_requests_the_snap_point_inside_the_dispatch()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer(snapPoints: [0.5, "200px"], defaultSnapPoint: "200px"));
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));

        Assert.Equal("run", await cut.InvokeAsync(() => Twin().Decide("snap-point:0", ReleaseJson)));
        Assert.Equal([((SnapPointValue?)0.5, EventReason.Swipe)], snapChanges);

        cancelSnap = true;
        Assert.Equal("stop", await cut.InvokeAsync(() => Twin().Decide("snap-point:none", ReleaseJson)));
        Assert.Equal(((SnapPointValue?)null, EventReason.Swipe), snapChanges[^1]);
        cut.WaitForAssertion(() => Assert.Contains("\"activeSnapPoint\":0.5", LastOptions(), StringComparison.Ordinal));
    }

    // DRW-ALG-01's canceled close on Blazor Server (DrawerViewport.tsx:562-566): the module reports the change to none and
    // then the dismissal it started optimistically; a canceled change to none drops the dismissal, so no close is requested,
    // and the next update names the canceled request.
    [Fact(DisplayName = "port: a dismissal after a canceled change to no snap point requests no close and is still answered")]
    [Trait("Requirement", "DRW-ALG-01")]
    public async Task A_dismissal_after_a_canceled_change_to_none_requests_no_close()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer(snapPoints: [0.5, "200px"], defaultSnapPoint: "200px"));
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));
        cancelSnap = true;

        await cut.InvokeAsync(() => Twin().OnSnapPointRequest($$"""{"request":1,"index":null,"event":{{ReleaseJson}}}"""));
        await cut.InvokeAsync(() => Twin().OnDismissRequest($$"""{"request":1,"event":{{ReleaseJson}}}"""));

        Assert.Empty(changes);
        cut.WaitForAssertion(() =>
        {
            string options = LastOptions();
            Assert.Contains("\"canceledSnap\":1", options, StringComparison.Ordinal);
            Assert.Contains("\"answeredDismiss\":1", options, StringComparison.Ordinal);
            Assert.Contains("\"open\":true", options, StringComparison.Ordinal);
        });

        // A later dismissal with no canceled change before it closes.
        cancelSnap = false;
        await cut.InvokeAsync(() => Twin().OnSnapPointRequest($$"""{"request":2,"index":null,"event":{{ReleaseJson}}}"""));
        await cut.InvokeAsync(() => Twin().OnDismissRequest($$"""{"request":2,"event":{{ReleaseJson}}}"""));
        Assert.Equal([(false, EventReason.Swipe)], changes);
    }

    // The audit of 2026-12-01 (F4): a request the module reports runs the consumer's callbacks, and an exception there
    // reaches the part's error boundary, as it does from an outside press (DialogRootBehavior routes its session's
    // requests). The request is still answered, so the module rolls the dismissal or the shown snap point back while the
    // drawer stays open.
    [Fact(DisplayName = "port: a dismiss report whose close throws routes the exception to the drawer and still answers the request")]
    [Trait("Requirement", "DRW-PTR-14")]
    [Trait("Requirement", "DRW-EVT-01")]
    public async Task A_dismiss_report_whose_close_throws_routes_the_exception()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer());
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));
        throwOnChange = true;

        await cut.InvokeAsync(() => Twin().OnDismissRequest($$"""{"request":1,"event":{{ReleaseJson}}}"""));

        Exception fault = await test.Context.Renderer.UnhandledException.WaitAsync(TimeSpan.FromSeconds(5), Xunit.TestContext.Current.CancellationToken);
        Assert.Equal("The consumer's open change failed.", fault.Message);
        string options = await SentAsync(cut, "\"answeredDismiss\":1");
        Assert.Contains("\"open\":true", options, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: the dismiss point routes an exception of the close to the drawer")]
    [Trait("Requirement", "DRW-PTR-14")]
    public async Task The_dismiss_point_routes_an_exception_of_the_close()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer());
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));
        throwOnChange = true;

        // The close did not commit: the module numbers the dismissal and rolls it back on the answering update.
        Assert.Equal("run", await cut.InvokeAsync(() => Twin().Decide(DrawerTwin.DismissPoint, ReleaseJson)));

        Exception fault = await test.Context.Renderer.UnhandledException.WaitAsync(TimeSpan.FromSeconds(5), Xunit.TestContext.Current.CancellationToken);
        Assert.Equal("The consumer's open change failed.", fault.Message);
        string options = await SentAsync(cut, "\"answeredDismiss\":1");
        Assert.Contains("\"open\":true", options, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: a snap point report whose change throws routes the exception to the drawer and still answers the request")]
    [Trait("Requirement", "DRW-PTR-11")]
    [Trait("Requirement", "DRW-STA-03")]
    public async Task A_snap_point_report_whose_change_throws_routes_the_exception()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer(snapPoints: [0.5, "200px"], defaultSnapPoint: "200px"));
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));
        throwOnChange = true;

        await cut.InvokeAsync(() => Twin().OnSnapPointRequest($$"""{"request":1,"index":0,"event":{{ReleaseJson}}}"""));

        Exception fault = await test.Context.Renderer.UnhandledException.WaitAsync(TimeSpan.FromSeconds(5), Xunit.TestContext.Current.CancellationToken);
        Assert.Equal("The consumer's snap point change failed.", fault.Message);
        string options = await SentAsync(cut, "\"answeredSnap\":1");
        Assert.Contains("\"activeSnapPoint\":\"200px\"", options, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: the snap-point point routes an exception of the change to the drawer")]
    [Trait("Requirement", "DRW-PTR-11")]
    public async Task The_snap_point_point_routes_an_exception_of_the_change()
    {
        IRenderedComponent<IComponent> cut = test.Context.Render(Drawer(snapPoints: [0.5, "200px"], defaultSnapPoint: "200px"));
        cut.WaitForAssertion(() => Assert.Single(ViewportAttaches()));
        throwOnChange = true;

        Assert.Equal("run", await cut.InvokeAsync(() => Twin().Decide("snap-point:0", ReleaseJson)));

        Exception fault = await test.Context.Renderer.UnhandledException.WaitAsync(TimeSpan.FromSeconds(5), Xunit.TestContext.Current.CancellationToken);
        Assert.Equal("The consumer's snap point change failed.", fault.Message);
        Assert.Equal([((SnapPointValue?)0.5, EventReason.Swipe)], snapChanges);
        Assert.Contains("\"activeSnapPoint\":\"200px\"", await cut.InvokeAsync(LastOptions), StringComparison.Ordinal);
    }

    // After a routed fault, bUnit's WaitForAssertion rethrows it, so the options are read on the renderer's dispatcher until
    // the update that carries the fragment has been sent; the decision points send it after the fault, a yield later.
    private async Task<string> SentAsync(IRenderedComponent<IComponent> cut, string fragment)
    {
        string options = string.Empty;
        for (int attempt = 0; attempt < 250; attempt++)
        {
            options = await cut.InvokeAsync(LastOptions);
            if (options.Contains(fragment, StringComparison.Ordinal))
            {
                return options;
            }

            await Task.Delay(20, Xunit.TestContext.Current.CancellationToken);
        }

        Assert.Contains(fragment, options, StringComparison.Ordinal);
        return options;
    }

    private DrawerTwin Twin() => ((DotNetObjectReference<DrawerTwin>)ViewportAttaches()[^1].Arguments[2]!).Value;

    // Slice 3: the Popup attaches its own handle (role `popup`) to the same module; these titles read the Viewport's.
    private List<JSRuntimeInvocation> ViewportAttaches() =>
        drawerModule.Invocations["attach"].Where(attach => IsViewport(attach.Arguments[1])).ToList();

    private List<JSRuntimeInvocation> ViewportUpdates() =>
        drawerHandle.Invocations["update"].Where(update => IsViewport(update.Arguments[0])).ToList();

    private static bool IsViewport(object? options) =>
        options is string json && json.Contains("\"role\":\"viewport\"", StringComparison.Ordinal);

    private string LastOptions()
    {
        List<JSRuntimeInvocation> updates = ViewportUpdates();
        return (updates.Count > 0 ? updates[^1].Arguments[0] : ViewportAttaches()[^1].Arguments[1]) as string ?? string.Empty;
    }

    private RenderFragment Drawer(
        Func<DrawerPopupState, string?>? popupClass = null,
        IReadOnlyList<SnapPointValue>? snapPoints = null,
        SnapPointValue? defaultSnapPoint = null,
        bool sequential = false) => builder =>
    {
        builder.OpenComponent<DrawerRoot<NoPayload>>(0);
        builder.AddComponentParameter(1, nameof(DrawerRoot<NoPayload>.DefaultOpen), true);
        if (snapPoints is not null)
        {
            builder.AddComponentParameter(5, nameof(DrawerRoot<NoPayload>.SnapPoints), snapPoints);
            builder.AddComponentParameter(6, nameof(DrawerRoot<NoPayload>.DefaultSnapPoint), defaultSnapPoint);
            builder.AddComponentParameter(7, nameof(DrawerRoot<NoPayload>.SnapToSequentialPoints), sequential);
            builder.AddComponentParameter(8, nameof(DrawerRoot<NoPayload>.OnSnapPointChange), EventCallback.Factory.Create<ValueChangeEventArgs<SnapPointValue?>>(this, args =>
            {
                snapChanges.Add((args.Value, args.Details.Reason));
                if (throwOnChange)
                {
                    throw new InvalidOperationException("The consumer's snap point change failed.");
                }

                if (cancelSnap)
                {
                    args.Details.Cancel();
                }
            }));
        }

        builder.AddComponentParameter(2, nameof(DrawerRoot<NoPayload>.OnOpenChange), EventCallback.Factory.Create<ValueChangeEventArgs<bool>>(this, args =>
        {
            changes.Add((args.Value, args.Details.Reason));
            if (throwOnChange)
            {
                throw new InvalidOperationException("The consumer's open change failed.");
            }

            if (cancelClose)
            {
                args.Details.Cancel();
            }
        }));
        builder.AddComponentParameter(3, nameof(DrawerRoot<NoPayload>.ChildContent), (RenderFragment)(root =>
        {
            root.OpenComponent<DrawerPortal>(0);
            root.AddComponentParameter(1, nameof(DrawerPortal.ChildContent), (RenderFragment)(portal =>
            {
                portal.OpenComponent<DrawerBackdrop>(0);
                portal.CloseComponent();
                portal.OpenComponent<DrawerViewport>(2);
                portal.AddAttribute(3, "data-testid", "viewport");
                portal.AddComponentParameter(4, nameof(DrawerViewport.ChildContent), (RenderFragment)(viewport =>
                {
                    viewport.OpenComponent<DrawerPopup>(0);
                    if (popupClass is not null)
                    {
                        viewport.AddComponentParameter(1, nameof(DrawerPopup.ClassValue), popupClass);
                    }

                    viewport.CloseComponent();
                }));
                portal.CloseComponent();
            }));
            root.CloseComponent();
        }));
        builder.CloseComponent();
    };
}
