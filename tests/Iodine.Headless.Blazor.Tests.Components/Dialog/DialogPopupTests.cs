using AngleSharp.Dom;
using Bunit;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

// The stalling runtime below is a test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// The <c>[L2]</c> titles of <c>DialogPopup.test.tsx</c>: the missing root (DLG-EDGE-02), <c>keepMounted</c> (DLG-API-17,
/// DOM-18, ANI-01), the nested count (DLG-STA-04/05, DOM-19) and the style hooks (DLG-STR-12, STA-03, STA-13, DOM-21/22).
/// Titles are Base UI's. Base UI's nested-count titles read <c>getComputedStyle</c> in a browser; the inline declaration C#
/// writes in the commit path is the same value, observed here in the markup of the batch that changed the count. The
/// nested dialogs open and close through their controlled <c>Open</c> (the count's path is the commit, whatever the
/// request's origin); the AlertDialog titles are track 9's.
/// </summary>
public sealed class DialogPopupTests : IDisposable
{
    private readonly DialogTestContext test = new();

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Fact(DisplayName = "throws a descriptive error when rendered outside <Dialog.Root>")]
    [Trait("Requirement", "DLG-EDGE-02")]
    public void Throws_a_descriptive_error_when_rendered_outside_the_root()
    {
        InvalidOperationException error = Assert.Throws<InvalidOperationException>(() => test.Context.Render<DialogPopup>());
        Assert.Equal("Iodine: The `DialogRoot` context is missing. Dialog parts must be placed within `<DialogRoot>`.", error.Message);
    }

    [Fact(DisplayName = "should keep the dialog mounted when keepMounted=true")]
    [Trait("Requirement", "DLG-API-17")]
    [Trait("Requirement", "DLG-DOM-18")]
    [Trait("Requirement", "DLG-ANI-01")]
    public void Should_keep_the_dialog_mounted_when_keepMounted_is_true()
    {
        IRenderedComponent<DialogHarness> cut = Closed(keepMounted: true);

        IElement popup = cut.Find("[role=dialog]");
        Assert.True(popup.HasAttribute("hidden"));
    }

    [Theory(DisplayName = "should not keep the dialog mounted when keepMounted=")]
    [InlineData("false")]
    [InlineData("undefined")]
    [Trait("Requirement", "DLG-API-17")]
    [Trait("Requirement", "DLG-ANI-01")]
    public void Should_not_keep_the_dialog_mounted_when_keepMounted_is(string name)
    {
        IRenderedComponent<DialogHarness> cut = Closed(keepMounted: name == "false" ? false : null);

        Assert.Empty(cut.FindAll("[role=dialog]"));
    }

    [Fact(DisplayName = "provides the number of open nested dialogs as a CSS variable")]
    [Trait("Requirement", "DLG-STA-04")]
    [Trait("Requirement", "DLG-DOM-19")]
    public void Provides_the_number_of_open_nested_dialogs_as_a_CSS_variable()
    {
        IRenderedComponent<DialogNestedHarness> cut = test.Context.Render<DialogNestedHarness>(p => p
            .Add(x => x.Levels, 3)
            .Add(x => x.Level2Open, false)
            .Add(x => x.Level3Open, false));
        Assert.Equal("0", NestedDialogs(cut, 1));

        cut.Render(p => p.Add(x => x.Level2Open, true));
        Assert.Equal("1", NestedDialogs(cut, 1));

        cut.Render(p => p.Add(x => x.Level3Open, true));
        Assert.Equal("2", NestedDialogs(cut, 1));
        Assert.Equal("1", NestedDialogs(cut, 2));

        cut.Render(p => p.Add(x => x.Level3Open, false));
        Assert.Equal("1", NestedDialogs(cut, 1));

        cut.Render(p => p.Add(x => x.Level2Open, false));
        Assert.Equal("0", NestedDialogs(cut, 1));
    }

    [Fact(DisplayName = "decrements the count when an open nested dialog is unmounted")]
    [Trait("Requirement", "DLG-STA-05")]
    [Trait("Requirement", "DLG-DOM-19")]
    public void Decrements_the_count_when_an_open_nested_dialog_is_unmounted()
    {
        IRenderedComponent<DialogNestedHarness> cut = test.Context.Render<DialogNestedHarness>(p => p.Add(x => x.Levels, 2));
        Assert.Equal("1", NestedDialogs(cut, 1));

        cut.Render(p => p.Add(x => x.Level2Mounted, false));

        Assert.Equal("0", NestedDialogs(cut, 1));
        Assert.False(cut.Find("[data-testid=level-1-popup]").HasAttribute("data-nested-dialog-open"));
    }

    [Fact(DisplayName = "does not change the count when a closed nested dialog is unmounted")]
    [Trait("Requirement", "DLG-STA-05")]
    public void Does_not_change_the_count_when_a_closed_nested_dialog_is_unmounted()
    {
        IRenderedComponent<DialogNestedHarness> cut = test.Context.Render<DialogNestedHarness>(p => p.Add(x => x.Levels, 2).Add(x => x.Level2Open, false));
        Assert.Equal("0", NestedDialogs(cut, 1));
        Assert.Single(cut.FindAll("[data-testid=level-2-trigger]"));

        cut.Render(p => p.Add(x => x.Level2Mounted, false));

        Assert.Empty(cut.FindAll("[data-testid=level-2-trigger]"));
        Assert.Equal("0", NestedDialogs(cut, 1));
    }

    [Fact(DisplayName = "adds the `nested` and `nested-dialog-open` style hooks if a dialog has a parent dialog")]
    [Trait("Requirement", "DLG-STR-12")]
    [Trait("Requirement", "DLG-STA-03")]
    [Trait("Requirement", "DLG-STA-13")]
    [Trait("Requirement", "DLG-DOM-21")]
    [Trait("Requirement", "DLG-DOM-22")]
    public void Adds_the_nested_and_nested_dialog_open_style_hooks_if_a_dialog_has_a_parent_dialog()
    {
        IRenderedComponent<DialogNestedHarness> cut = test.Context.Render<DialogNestedHarness>(p => p.Add(x => x.Levels, 3).Add(x => x.Level3Open, false));

        IElement parent = cut.Find("[data-testid=level-1-popup]");
        IElement nested = cut.Find("[data-testid=level-2-popup]");
        Assert.False(parent.HasAttribute("data-nested"));
        Assert.True(nested.HasAttribute("data-nested"));
        Assert.True(parent.HasAttribute("data-nested-dialog-open"));
        Assert.False(nested.HasAttribute("data-nested-dialog-open"));
    }

    private static string NestedDialogs(IRenderedComponent<DialogNestedHarness> cut, int level)
    {
        string style = cut.Find($"[data-testid=level-{level}-popup]").GetAttribute("style") ?? string.Empty;
        const string prefix = "--nested-dialogs: ";
        int start = style.IndexOf(prefix, StringComparison.Ordinal);
        Assert.True(start >= 0, $"no --nested-dialogs in \"{style}\"");
        int end = style.IndexOf(';', start);
        return (end < 0 ? style[(start + prefix.Length)..] : style[(start + prefix.Length)..end]).Trim();
    }

    private IRenderedComponent<DialogHarness> Closed(bool? keepMounted) => test.Context.Render<DialogHarness>(p =>
    {
        p.Add(x => x.ControlledOpen, false).Add(x => x.Modal, false).Add(x => x.WithTrigger, false);
        if (keepMounted is { } value)
        {
            p.Add(x => x.KeepMounted, value);
        }
    });

    // DLG-KEY-09 (dialog/popup/DialogPopup.tsx:82-86): the Popup stops the composite keys unconditionally, through the
    // `popup` module's Popup role (PopupElementOptions.StopCompositeKeys, M4 track 5's name), so a dialog opened from a
    // toolbar item never moves the toolbar's focus.
    [Fact(DisplayName = "port: the popup attaches the popup module's Popup role and stops the composite keys")]
    [Trait("Requirement", "DLG-KEY-09")]
    public void The_popup_attaches_the_popup_modules_popup_role_and_stops_the_composite_keys()
    {
        test.Context.Render<DialogHarness>(p => p.Add(x => x.DefaultOpen, true).Add(x => x.Modal, false));

        string options = Assert.Single(DialogTestContext.AttachOptions(test.PopupModule))!;
        Assert.Contains("\"popup\":{\"stopCompositeKeys\":true}", options, StringComparison.Ordinal);
    }

    // PR 401's verifier nit (issue 381, M6 track 10): the send order of DLG-KEY-09's key stop is pinned at L2 as well as by the
    // L4 stall title. While the popup module's import is held, the focus manager's first attach, which applies the initial
    // focus, is not sent; once the import answers, the popup module's attach is sent first. PR 401 fixed this, so the title
    // is a coverage port.
    [Fact(DisplayName = "port: the focus manager's first attach is sent after the popup module's attach")]
    [Trait("Requirement", "DLG-KEY-09")]
    [Trait("Coverage", "pr-401")]
    public async Task The_focus_managers_first_attach_is_sent_after_the_popup_modules_attach()
    {
        SendOrder order = new();
        test.Context.Services.AddSingleton<IJSRuntime>(new SendOrderRuntime(test.Context.JSInterop.JSRuntime, order));
        test.Context.Render<DialogHarness>(p => p.Add(x => x.DefaultOpen, true).Add(x => x.Modal, false));
        Assert.Empty(order.Attaches);

        order.Release();

        await order.FocusAttached.WaitAsync(TimeSpan.FromSeconds(5), Xunit.TestContext.Current.CancellationToken);
        Assert.Equal("popup.js", order.Attaches[0]);
    }

    // The fallback of the same order: a popup module whose import fails sends no stop, so the focus manager attaches as it did
    // before the order rather than waiting for ever.
    [Fact(DisplayName = "port: a popup module import that fails lets the focus manager attach")]
    [Trait("Requirement", "DLG-KEY-09")]
    [Trait("Coverage", "pr-401")]
    public async Task A_popup_module_import_that_fails_lets_the_focus_manager_attach()
    {
        SendOrder order = new();
        test.Context.Services.AddSingleton<IJSRuntime>(new SendOrderRuntime(test.Context.JSInterop.JSRuntime, order));
        test.Context.Render<DialogHarness>(p => p.Add(x => x.DefaultOpen, true).Add(x => x.Modal, false));
        Assert.Empty(order.Attaches);

        order.Fail(new JSException("Iodine: the module failed to load"));

        await order.FocusAttached.WaitAsync(TimeSpan.FromSeconds(5), Xunit.TestContext.Current.CancellationToken);
        Assert.Equal(["focus-manager.js"], order.Attaches);
    }

    // Issue 134's class on Server (run 40782584447): the popup's handles attach after its render (the Popup role and the
    // floating handle after the portal's move), each behind its module's import, so a close that unmounts the popup can
    // remove its element before an attach answers, and the module then finds no element for the reference. The part has
    // left, so the error is dropped, as a twin drops an attach its disposal overtook. The focus manager's dispose is held,
    // as a Server round trip holds it.
    [Fact(DisplayName = "port: a popup that unmounts before the popup module's attach answers drops the missing-element error")]
    [Trait("Requirement", "DLG-KEY-09")]
    public Task A_popup_that_unmounts_before_the_popup_modules_attach_answers_drops_the_missing_element_error() =>
        AssertUnmountDropsTheStalledAttachAsync("popup.js", optionsFragment: null, modal: false);

    [Fact(DisplayName = "port: a popup that unmounts before its floating handle's attach answers drops the missing-element error")]
    [Trait("Requirement", "DLG-ANI-07")]
    public Task A_popup_that_unmounts_before_its_floating_handles_attach_answers_drops_the_missing_element_error() =>
        AssertUnmountDropsTheStalledAttachAsync("interactions.js", "\"floating\":", modal: false);

    [Fact(DisplayName = "port: a modal popup that unmounts before its scroll lock's attach answers drops the missing-element error")]
    [Trait("Requirement", "DLG-ANI-07")]
    public Task A_modal_popup_that_unmounts_before_its_scroll_locks_attach_answers_drops_the_missing_element_error() =>
        AssertUnmountDropsTheStalledAttachAsync("scroll-lock.js", optionsFragment: null, modal: true);

    // Issue 149's residual (its comment of 2026-10-29): DialogTransitions created its twin after awaiting the portal's move
    // without a disposed check, so a popup, backdrop or viewport disposed while the move was pending leaked a twin.
    [Fact(DisplayName = "port: a dialog disposed while its portal's move is pending creates no transitions twin")]
    [Trait("Requirement", "DLG-ANI-07")]
    public async Task A_dialog_disposed_while_its_portals_move_is_pending_creates_no_transitions_twin()
    {
        HeldAttachRuntime runtime = new(test.Context.JSInterop.JSRuntime, "portal.js", dispatcher: () => test.Context.Renderer.Dispatcher);
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        test.Context.Render<DialogHarness>(p => p.Add(x => x.DefaultOpen, true).Add(x => x.Modal, false));
        int before = runtime.Imports.Count(path => path.EndsWith("/transitions.js", StringComparison.Ordinal));

        await test.Context.DisposeComponentsAsync();
        runtime.Release();
        await Task.Delay(100, Xunit.TestContext.Current.CancellationToken);

        Assert.Equal(before, runtime.Imports.Count(path => path.EndsWith("/transitions.js", StringComparison.Ordinal)));
    }

    // Issue 213 (the shape PR 183 fixed in Menu's item indicator): a render during the pending transitions attach awaited it
    // and sent nothing. After its attach Dialog sends only a moved unmount request count, so an unmount requested during the
    // attach waited for the next render, with the retained close's ending phase held until then.
    [Fact(DisplayName = "port: an unmount requested while the popup's transitions handle attaches reaches the module once it attaches")]
    [Trait("Requirement", "DLG-EVT-05")]
    public async Task An_unmount_while_the_popups_handle_attaches_reaches_the_module()
    {
        HeldAttachRuntime runtime = new(test.Context.JSInterop.JSRuntime, "transitions.js", dispatcher: () => test.Context.Renderer.Dispatcher);
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        IRenderedComponent<DialogHarness> cut = test.Context.Render<DialogHarness>(p => p
            .Add(x => x.DefaultOpen, true)
            .Add(x => x.Modal, false)
            .Add(x => x.KeepMounted, true)
            .Add(x => x.OnOpenChange, args =>
            {
                if (!args.Value)
                {
                    ((OpenChangeEventDetails)args.Details).PreventUnmountOnClose();
                }
            }));
        await runtime.WaitForHeldAttachAsync(options => options.Contains("\"reportOpenComplete\":true", StringComparison.Ordinal));

        // A retained close, then the consumer's unmount, both before the attach returns.
        await test.RequestAsync(cut, open: false, "escape-key", DialogTestContext.EscapeJson);
        await cut.InvokeAsync(() => cut.Instance.Root!.Unmount());
        runtime.Release();

        Assert.True(await HeldAttachRuntime.SentUpdateAsync(test.Context.Renderer.Dispatcher, test.TransitionsHandle, options => options.Contains("\"unmountRequests\":1", StringComparison.Ordinal)));
    }

    // ADR 04 Amendments 2026-12-29 ("an open and a close the page never showed"): two renders of one step carry the open and the close, and the page may
    // apply both in one task. C# waits for the exit, and the page's report ends it. One render that carries both is `UnseenOpenTests`'s.
    [Fact(DisplayName = "port: a kept popup opened and closed in two renders of one step has lost its hidden, and the page's report ends the close")]
    [Trait("Requirement", "TRN-ANI-18")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_kept_popup_opened_and_closed_in_two_renders_waits_for_the_pages_report()
    {
        DialogHandle<NoPayload> handle = new();
        IRenderedComponent<DialogHarness> cut = test.Context.Render<DialogHarness>(p => p
            .Add(x => x.TriggerMode, "detached")
            .Add(x => x.Handle, handle)
            .Add(x => x.Modal, false)
            .Add(x => x.KeepMounted, true));

        await cut.InvokeAsync(async () =>
        {
            await handle.OpenAsync(null);
            await handle.CloseAsync();
        });

        IElement popup = cut.Find("[data-testid=popup]");
        Assert.True(popup.HasAttribute("data-closed"));
        Assert.False(popup.HasAttribute("hidden"));
        Assert.Empty(cut.Instance.Completes);

        await test.CompletePopupTransitionAsync(cut, open: false);

        Assert.True(cut.Find("[data-testid=popup]").HasAttribute("hidden"));
        Assert.Equal([false], cut.Instance.Completes);
    }

    // ADR 04 Amendments 2026-12-30, "a Dialog tells the page of what no render shows it". Behind a close the application kept, the popup is mounted
    // and closed before and after: the render carries no change, and the page has nothing to end the close with.
    [Fact(DisplayName = "port: a dialog opened and closed in one render behind a close it kept tells the page, which ends the close")]
    [Trait("Requirement", "TRN-ANI-18")]
    public async Task A_dialog_opened_and_closed_in_one_render_behind_a_close_it_kept_tells_the_page()
    {
        DialogHandle<NoPayload> handle = new();
        int closes = 0;
        IRenderedComponent<DialogHarness> cut = test.Context.Render<DialogHarness>(p => p
            .Add(x => x.TriggerMode, "detached")
            .Add(x => x.Handle, handle)
            .Add(x => x.Modal, false)
            .Add(x => x.KeepMounted, true)
            .Add(x => x.OnOpenChange, args =>
            {
                if (!args.Value && closes++ == 0)
                {
                    ((OpenChangeEventDetails)args.Details).PreventUnmountOnClose();
                }
            }));
        cut.WaitForAssertion(() => Assert.Contains(DialogTestContext.AttachOptions(test.TransitionsModule), options => options!.Contains("\"reportOpenComplete\":true", StringComparison.Ordinal)));

        // An event's handler, so its renders are one.
        IElement both = test.Context.Render(builder =>
        {
            builder.OpenElement(0, "button");
            builder.AddAttribute(1, "onclick", Microsoft.AspNetCore.Components.EventCallback.Factory.Create(this, OnceAsync));
            builder.CloseElement();
        }).Find("button");
        await both.ClickAsync();

        // The close the application keeps shows the popup until its request.
        Assert.False(cut.Find("[data-testid=popup]").HasAttribute("hidden"));
        await both.ClickAsync();

        Assert.True(await HeldAttachRuntime.SentUpdateAsync(
            test.Context.Renderer.Dispatcher,
            test.TransitionsHandle,
            options => options.Contains("\"openRevision\":4", StringComparison.Ordinal) && options.Contains("\"open\":false", StringComparison.Ordinal) && !options.Contains("\"retainExit\":true", StringComparison.Ordinal)));

        async Task OnceAsync()
        {
            await handle.OpenAsync(null);
            await handle.CloseAsync();
        }
    }

    // ADR 04 Amendments 2026-12-30, "a part no render showed open stays hidden".
    [Fact(DisplayName = "port: an open no render showed before the dialog's script came is not reported as completed")]
    [Trait("Requirement", "TRN-ANI-18")]
    public async Task An_open_no_render_showed_before_the_script_came_is_not_reported_as_completed()
    {
        HeldAttachRuntime runtime = new(test.Context.JSInterop.JSRuntime, "transitions.js", holdImport: true, dispatcher: () => test.Context.Renderer.Dispatcher);
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        DialogHandle<NoPayload> handle = new();
        IRenderedComponent<DialogHarness> cut = test.Context.Render<DialogHarness>(p => p
            .Add(x => x.TriggerMode, "detached")
            .Add(x => x.Handle, handle)
            .Add(x => x.Modal, false)
            .Add(x => x.KeepMounted, true));

        await test.Context.Render(builder =>
        {
            builder.OpenElement(0, "button");
            builder.AddAttribute(1, "onclick", Microsoft.AspNetCore.Components.EventCallback.Factory.Create(this, async () =>
            {
                await handle.OpenAsync(null);
                await handle.CloseAsync();
            }));
            builder.CloseElement();
        }).Find("button").ClickAsync();
        runtime.Release();
        cut.WaitForAssertion(() => Assert.Contains(DialogTestContext.AttachOptions(test.TransitionsModule), options => options!.Contains("\"reportOpenComplete\":true", StringComparison.Ordinal)));

        bool[] completes = await cut.InvokeAsync(() => cut.Instance.Completes.ToArray());
        Assert.Equal([false], completes);
    }

    [Fact(DisplayName = "port: a dialog whose attach carried a close it kept tells the page once the dialog opens again")]
    [Trait("Requirement", "TRN-ANI-24")]
    public async Task A_dialog_whose_attach_carried_a_close_it_kept_tells_the_page_once_it_opens_again()
    {
        HeldAttachRuntime runtime = new(test.Context.JSInterop.JSRuntime, "transitions.js", holdImport: true, dispatcher: () => test.Context.Renderer.Dispatcher);
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        DialogHandle<NoPayload> handle = new();
        int closes = 0;
        IRenderedComponent<DialogHarness> cut = test.Context.Render<DialogHarness>(p => p
            .Add(x => x.TriggerMode, "detached")
            .Add(x => x.Handle, handle)
            .Add(x => x.DefaultOpen, true)
            .Add(x => x.Modal, false)
            .Add(x => x.KeepMounted, true)
            .Add(x => x.OnOpenChange, args =>
            {
                if (!args.Value && closes++ == 0)
                {
                    ((OpenChangeEventDetails)args.Details).PreventUnmountOnClose();
                }
            }));
        await cut.InvokeAsync(handle.CloseAsync);
        runtime.Release();
        cut.WaitForAssertion(() => Assert.Contains(DialogTestContext.AttachOptions(test.TransitionsModule), options => options!.Contains("\"retainExit\":true", StringComparison.Ordinal)));

        await cut.InvokeAsync(() => handle.OpenAsync(null));

        Assert.True(await HeldAttachRuntime.SentUpdateAsync(
            test.Context.Renderer.Dispatcher,
            test.TransitionsHandle,
            options => options.Contains("\"open\":true", StringComparison.Ordinal) && !options.Contains("\"retainExit\":true", StringComparison.Ordinal)));
    }

    // The neighbour that stays: the page reads an ordinary open and close from the render itself, with no message for each.
    [Fact(DisplayName = "port: a dialog sends the page no update for an open and a close it can see")]
    [Trait("Requirement", "TRN-ANI-18")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_dialog_sends_the_page_no_update_for_an_open_and_a_close_it_can_see()
    {
        DialogHandle<NoPayload> handle = new();
        IRenderedComponent<DialogHarness> cut = test.Context.Render<DialogHarness>(p => p
            .Add(x => x.TriggerMode, "detached")
            .Add(x => x.Handle, handle)
            .Add(x => x.Modal, false)
            .Add(x => x.KeepMounted, true));
        cut.WaitForAssertion(() => Assert.Contains(DialogTestContext.AttachOptions(test.TransitionsModule), options => options!.Contains("\"reportOpenComplete\":true", StringComparison.Ordinal)));

        await cut.InvokeAsync(() => handle.OpenAsync(null));
        await cut.InvokeAsync(handle.CloseAsync);
        await cut.InvokeAsync(() => handle.OpenAsync(null));

        Assert.Empty(DialogTestContext.UpdateOptions(test.TransitionsHandle));
    }

    private async Task AssertUnmountDropsTheStalledAttachAsync(string module, string? optionsFragment, bool modal)
    {
        StalledAttachRuntime runtime = new(test.Context.JSInterop.JSRuntime, module, optionsFragment);
        test.Context.Services.AddSingleton<IJSRuntime>(runtime);
        JSRuntimeInvocationHandler focusDispose = test.FocusManagerHandle.SetupVoid("dispose", _ => true);
        IRenderedComponent<DialogHarness> cut = test.Context.Render<DialogHarness>(p => p.Add(x => x.ControlledOpen, true).Add(x => x.Modal, modal));
        Assert.Equal(1, runtime.Attaches);

        cut.Render(p => p.Add(x => x.ControlledOpen, false));
        await test.CompletePopupTransitionAsync(cut, open: false);
        Assert.Empty(cut.FindAll("[role=dialog]"));
        runtime.FailAttach(new JSException("Iodine: no element for the reference"));

        Task<Exception> unhandled = test.Context.Renderer.UnhandledException;
        if (await Task.WhenAny(unhandled, Task.Delay(TimeSpan.FromMilliseconds(500), Xunit.TestContext.Current.CancellationToken)) == unhandled)
        {
            Exception caught = await unhandled;
            Assert.Fail($"The renderer caught {caught.GetType().Name}: {caught.Message}");
        }

        focusDispose.SetVoidResult();
    }

    // One module's attach (those whose options hold the fragment, when given) waits until the test fails it; every other
    // call goes to bUnit's runtime and its module.
    private sealed class StalledAttachRuntime(IJSRuntime inner, string module, string? optionsFragment) : IJSRuntime
    {
        private readonly TaskCompletionSource<IJSObjectReference> attach = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public int Attaches { get; private set; }

        public void FailAttach(Exception exception) => attach.SetException(exception);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            ValueTask<TValue> invocation = inner.InvokeAsync<TValue>(identifier, cancellationToken, args);
            return identifier == "import" && args is [string path] && path.EndsWith("/" + module, StringComparison.Ordinal)
                ? new ValueTask<TValue>(WrapAsync(invocation))
                : invocation;
        }

        private async Task<TValue> WrapAsync<TValue>(ValueTask<TValue> import) =>
            (TValue)(object)new StalledModule(this, (IJSObjectReference)(await import)!);

        private ValueTask<TValue>? Stall<TValue>(string identifier, object?[]? args)
        {
            if (identifier != "attach" || (optionsFragment is not null && !(args is [_, string options, ..] && options.Contains(optionsFragment, StringComparison.Ordinal))))
            {
                return null;
            }

            Attaches++;
            return new ValueTask<TValue>(attach.Task.ContinueWith(task => (TValue)task.GetAwaiter().GetResult(), TaskScheduler.Default));
        }

        private sealed class StalledModule(StalledAttachRuntime runtime, IJSObjectReference inner) : IJSObjectReference
        {
            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) =>
                runtime.Stall<TValue>(identifier, args) ?? inner.InvokeAsync<TValue>(identifier, cancellationToken, args);

            public ValueTask DisposeAsync() => inner.DisposeAsync();
        }
    }

    // The popup module's import, held until the test releases or fails it, and the attaches of the popup and focus-manager
    // modules in the order they were sent. Its control methods live here, not on the runtime (BL0016 at the call site).
    private sealed class SendOrder
    {
        private readonly TaskCompletionSource import = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource focusAttached = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly List<string> attaches = [];

        public IReadOnlyList<string> Attaches
        {
            get
            {
                lock (attaches)
                {
                    return [.. attaches];
                }
            }
        }

        public Task Import => import.Task;

        public Task FocusAttached => focusAttached.Task;

        public void Release() => import.SetResult();

        public void Fail(Exception exception) => import.SetException(exception);

        public void Record(string module)
        {
            lock (attaches)
            {
                attaches.Add(module);
            }

            if (module == "focus-manager.js")
            {
                focusAttached.TrySetResult();
            }
        }
    }

    private sealed class SendOrderRuntime(IJSRuntime inner, SendOrder order) : IJSRuntime
    {
        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
        {
            ValueTask<TValue> invocation = inner.InvokeAsync<TValue>(identifier, cancellationToken, args);
            if (identifier != "import" || args is not [string path])
            {
                return invocation;
            }

            string? module = path.EndsWith("/popup.js", StringComparison.Ordinal) ? "popup.js"
                : path.EndsWith("/focus-manager.js", StringComparison.Ordinal) ? "focus-manager.js"
                : null;
            return module is null ? invocation : new ValueTask<TValue>(WrapAsync(invocation, module));
        }

        private async Task<TValue> WrapAsync<TValue>(ValueTask<TValue> import, string module)
        {
            IJSObjectReference reference = (IJSObjectReference)(await import)!;
            if (module == "popup.js")
            {
                await order.Import;
            }

            return (TValue)(object)new RecordingModule(order, module, reference);
        }

        private sealed class RecordingModule(SendOrder order, string module, IJSObjectReference inner) : IJSObjectReference
        {
            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => InvokeAsync<TValue>(identifier, CancellationToken.None, args);

            public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args)
            {
                if (identifier == "attach")
                {
                    order.Record(module);
                }

                return inner.InvokeAsync<TValue>(identifier, cancellationToken, args);
            }

            public ValueTask DisposeAsync() => inner.DisposeAsync();
        }
    }
}

#pragma warning restore BL0016
