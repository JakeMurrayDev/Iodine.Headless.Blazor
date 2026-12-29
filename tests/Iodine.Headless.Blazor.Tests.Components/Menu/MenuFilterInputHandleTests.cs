using AngleSharp.Dom;
using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

// Family tests use the project's root namespace (tests/Iodine.Headless.Blazor.Tests.Components/CONTEXT.md).
namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// L2: <see cref="MenuInput"/>'s <c>menu-filter</c> handle on the C# side, the twin contract (M5 track 12): the options it
/// attaches and updates with, and its reports reaching the provider (MNU-EVT-16, API-58) and the part's state
/// (MNU-STA-22), over <see cref="MenuFilterInputHost"/>. The module's own half is js/menu-filter.test.ts.
/// </summary>
public sealed class MenuFilterInputHandleTests : BunitContext
{
    private const string ModulePath = "./_content/Iodine.Headless.Blazor/js/menu-filter.js";

    private readonly BunitJSModuleInterop module;
    private readonly BunitJSModuleInterop handle;

    public MenuFilterInputHandleTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
        module = JSInterop.SetupModule(ModulePath);
        handle = module.SetupModule("attach", _ => true);
        handle.SetupVoid("update", _ => true).SetVoidResult();
    }

    [Fact(DisplayName = "port: attaches the input's handle with its menu key, the committed query, its revision and the open state")]
    [Trait("Requirement", "MNU-DOM-21")]
    [Trait("Requirement", "MNU-STA-22")]
    public void Attaches_the_input_handle_with_its_options()
    {
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p.Add(x => x.DefaultQuery, "re"));

        JSRuntimeInvocation attach = Assert.Single(module.Invocations["attach"], IsInput);
        Assert.Equal(cut.Find("input").GetAttribute("blazor:elementreference"), ((ElementReference)attach.Arguments[0]!).Id);
        string options = (string)attach.Arguments[1]!;
        Assert.Contains("\"part\":\"input\"", options, StringComparison.Ordinal);
        Assert.Contains("\"value\":\"re\"", options, StringComparison.Ordinal);
        Assert.Contains("\"valueRevision\":0", options, StringComparison.Ordinal);
        Assert.Contains("\"open\":true", options, StringComparison.Ordinal);
        Assert.Contains("\"keyboardOpen\":false", options, StringComparison.Ordinal);
        Assert.Matches("\"menuKey\":\"[^\"]+\"", options);
    }

    [Fact(DisplayName = "port: a typed edit requests the query with input-change and an emptied input with input-clear")]
    [Trait("Requirement", "MNU-EVT-16")]
    [Trait("Requirement", "MNU-API-58")]
    public async Task A_typed_edit_requests_the_query()
    {
        List<(string Value, EventReason Reason)> requests = [];
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<string> args) => requests.Add((args.Value, args.Details.Reason))));
        MenuFilterTwin twin = Twin();

        await cut.InvokeAsync(() => twin.OnValueChange("""{"value":"ap","reason":"input-change","event":null}"""));
        await cut.InvokeAsync(() => twin.OnValueChange("""{"value":"","reason":"input-clear","event":null}"""));

        Assert.Equal([("ap", EventReason.InputChange), ("", EventReason.InputClear)], requests);
    }

    [Fact(DisplayName = "port: a committed edit sends the query under the same revision, so a later keystroke is not overwritten")]
    [Trait("Requirement", "MNU-EVT-16")]
    [Trait("Requirement", "MNU-DOM-21")]
    public async Task A_committed_edit_keeps_the_revision()
    {
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>();
        MenuFilterTwin twin = Twin();

        await cut.InvokeAsync(() => twin.OnValueChange("""{"value":"ap","reason":"input-change","event":null}"""));

        string update = LastUpdate();
        Assert.Contains("\"value\":\"ap\"", update, StringComparison.Ordinal);
        Assert.Contains("\"valueRevision\":0", update, StringComparison.Ordinal);
        Assert.Equal("", cut.Find("input").GetAttribute("value"));
    }

    // MNU-EVT-16 (CI run 43244677309, menu.filter-items.spec.ts:198 [server] recorded "a|ap|ap" for "app"): a consumer whose
    // OnValueChange re-renders the provider re-applies it inside the request, before the commit. The query the input shows is
    // already the edit, so nothing is written back to it.
    [Fact(DisplayName = "port: a committed edit keeps the revision when the consumer's OnValueChange re-renders the provider")]
    [Trait("Requirement", "MNU-EVT-16")]
    [Trait("Requirement", "MNU-DOM-21")]
    public async Task A_committed_edit_keeps_the_revision_when_the_consumer_rerenders()
    {
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p.Add(x => x.RenderOnChange, true));
        MenuFilterTwin twin = Twin();
        int before = handle.Invocations["update"].Count(IsInput);

        await cut.InvokeAsync(() => twin.OnValueChange("""{"value":"ap","reason":"input-change","event":null}"""));

        string[] updates = [.. handle.Invocations["update"].Where(IsInput).Skip(before).Select(update => (string)update.Arguments[0]!)];
        Assert.NotEmpty(updates);
        Assert.All(updates, update => Assert.Contains("\"valueRevision\":0", update, StringComparison.Ordinal));
        Assert.Contains("\"value\":\"ap\"", updates[^1], StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: a canceled edit re-sends the committed query under a new revision")]
    [Trait("Requirement", "MNU-EVT-16")]
    [Trait("Requirement", "MNU-API-58")]
    public async Task A_canceled_edit_resends_the_query()
    {
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.DefaultQuery, "a")
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<string> args) => args.Details.Cancel()));
        MenuFilterTwin twin = Twin();

        await cut.InvokeAsync(() => twin.OnValueChange("""{"value":"ab","reason":"input-change","event":null}"""));

        string update = LastUpdate();
        Assert.Contains("\"value\":\"a\"", update, StringComparison.Ordinal);
        Assert.Contains("\"valueRevision\":1", update, StringComparison.Ordinal);
    }

    // Blazor sends a render again after a lost connection, and a call not. On Server the browser confirms the render after the
    // call that answers a typed edit has gone out, so the render brings a text the page refused once more; the module ignores a
    // repeated one by its revision. An accepted text is on the page already.
    [Theory(DisplayName = "port: on Server a text the page refused goes out again behind the render, and an accepted one does not")]
    [InlineData(1, 2)]
    [InlineData(0, 1, Traits = ["Coverage", "release-readiness"])]
    [Trait("Requirement", "MNU-EVT-16")]
    public async Task A_refused_text_goes_out_again_behind_the_render(int revision, int expected)
    {
        await using MenuFilterModuleAttachment attachment = new(new ServerRuntime(JSInterop.JSRuntime));
        ElementReference element = new("input");
        MenuFilterOptions before = new() { Part = MenuFilterTwin.InputPart, Value = "a", ValueRevision = 0, Open = true };
        await attachment.SyncAsync(element, before);

        MenuFilterOptions answer = before with { Value = revision == 0 ? "ab" : "a", ValueRevision = revision, InputAck = 1 };
        await attachment.UpdateIfAttachedAsync(answer);
        await attachment.SyncAsync(element, answer);
        await attachment.SyncAsync(element, answer);

        Assert.Equal(expected, handle.Invocations["update"].Count(IsInput));
    }

    // Whether the first call reached the page is not known until it is answered.
    [Fact(DisplayName = "port: on Server an update that follows one without an answer goes out again behind the render")]
    [Trait("Requirement", "MNU-EVT-16")]
    public async Task An_update_behind_an_unanswered_one_goes_out_again()
    {
        await using MenuFilterModuleAttachment attachment = new(new ServerRuntime(JSInterop.JSRuntime));
        MenuFilterOptions options = new() { Part = MenuFilterTwin.InputPart, Value = "a", ValueRevision = 0, Open = true };
        ElementReference element = new("input");
        await attachment.SyncAsync(element, options);

        JSRuntimeInvocationHandler unanswered = handle.SetupVoid("update", _ => true);
        Task first = attachment.UpdateIfAttachedAsync(options with { Value = "ab", InputAck = 1 });
        Task second = attachment.UpdateIfAttachedAsync(options with { Value = "abc", InputAck = 2 });
        unanswered.SetVoidResult();
        await Task.WhenAll(first, second);
        await attachment.SyncAsync(element, options with { Value = "abc", InputAck = 2 });

        Assert.Equal(3, handle.Invocations["update"].Count(IsInput));
    }

    // MNU-STA-18 on Server (menu.filter.spec.ts:1837 on CI, 2026-12-01): the module holds a list key pressed after a typed edit
    // until the edit's query has rendered, which it learns from C# echoing the edit's sequence once its request ran, whether
    // the query changed, stayed the same or was canceled.
    [Fact(DisplayName = "port: the input's handle hears the sequence of each typed edit once its request ran")]
    [Trait("Requirement", "MNU-STA-18")]
    [Trait("Requirement", "MNU-EVT-16")]
    public async Task The_input_handle_hears_each_edits_sequence()
    {
        bool cancel = false;
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<string> args) =>
            {
                if (cancel)
                {
                    args.Details.Cancel();
                }
            }));
        MenuFilterTwin twin = Twin();

        await cut.InvokeAsync(() => twin.OnValueChange("""{"value":"d","reason":"input-change","seq":1,"event":null}"""));
        Assert.Contains("\"inputAck\":1", LastUpdate(), StringComparison.Ordinal);

        await cut.InvokeAsync(() => twin.OnValueChange("""{"value":"d","reason":"input-change","seq":2,"event":null}"""));
        Assert.Contains("\"inputAck\":2", LastUpdate(), StringComparison.Ordinal);

        cancel = true;
        await cut.InvokeAsync(() => twin.OnValueChange("""{"value":"du","reason":"input-change","seq":3,"event":null}"""));
        Assert.Contains("\"inputAck\":3", LastUpdate(), StringComparison.Ordinal);
    }

    // ADR 21, decision 4: the module sends an edit again whose report, or only the answer to it, the connection took.
    [Fact(DisplayName = "port: an edit the module sends again is made once")]
    [Trait("Requirement", "MNU-EVT-16")]
    public async Task An_edit_sent_again_is_made_once()
    {
        List<string> changes = [];
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.OnValueChange, (ValueChangeEventArgs<string> args) =>
            {
                changes.Add(args.Value);
                args.Details.Cancel();
            }));
        MenuFilterTwin twin = Twin();

        foreach (int seq in new[] { 1, 1, 3, 3, 4 })
        {
            await cut.InvokeAsync(() => twin.OnValueChange($$"""{"value":"d{{seq}}","reason":"input-change","seq":{{seq}},"event":null}"""));
        }

        Assert.Equal(["d1", "d3", "d4"], changes);
        Assert.Contains("\"inputAck\":4", LastUpdate(), StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: mirrors the module's focus ring into the input's state")]
    [Trait("Requirement", "MNU-STA-22")]
    public async Task Mirrors_the_focus_ring_into_the_state()
    {
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p
            .Add(x => x.InputClass, state => state.Highlighted ? "ring" : "plain"));
        MenuFilterTwin twin = Twin();
        Assert.Equal("plain", cut.Find("input").ClassName);

        await cut.InvokeAsync(() => twin.OnHighlightedChange("""{"highlighted":true}"""));

        Assert.Equal("ring", cut.Find("input").ClassName);
        Assert.False(cut.Find("input").HasAttribute(MenuInputDataAttributes.Highlighted));
    }

    [Fact(DisplayName = "port: closing the menu tells the input's handle, which then drops edits")]
    [Trait("Requirement", "MNU-EVT-16")]
    public void Closing_the_menu_updates_the_handle()
    {
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>(p => p.Add(x => x.KeepMounted, true));

        cut.Render(p => p.Add(x => x.Open, false));

        Assert.Contains("\"open\":false", LastUpdate(), StringComparison.Ordinal);
    }

    [Fact(DisplayName = "port: the input's focus-out report closes the menu")]
    [Trait("Requirement", "MNU-KEY-26")]
    public async Task A_focus_out_report_closes_the_menu()
    {
        IRenderedComponent<MenuFilterInputHost> cut = Render<MenuFilterInputHost>();
        MenuFilterTwin twin = Twin();

        await cut.InvokeAsync(() => twin.OnFocusOut("""{"event":null}"""));

        cut.WaitForAssertion(() => Assert.False(cut.Instance.Open));
    }

    // The List attaches its own handle (its texts), so the input's attach and updates are told apart by their part.
    private static bool IsInput(JSRuntimeInvocation invocation) =>
        invocation.Arguments.Count > 0 && invocation.Arguments[^1] is not null && ((invocation.Arguments.FirstOrDefault(a => a is string) as string)?.Contains("\"part\":\"input\"", StringComparison.Ordinal) ?? false);

    private MenuFilterTwin Twin() => ((DotNetObjectReference<MenuFilterTwin>)module.Invocations["attach"].Last(IsInput).Arguments[2]!).Value;

    private string LastUpdate() => (string)handle.Invocations["update"].Last(IsInput).Arguments[0]!;

#pragma warning disable BL0016 // A test double, not interop: the analyzer reads its members as JS interop calls.
    // bUnit's runtime is an in-process one, as WebAssembly's is.
    private sealed class ServerRuntime(IJSRuntime inner) : IJSRuntime
    {
        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => inner.InvokeAsync<TValue>(identifier, args);

        public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) =>
            inner.InvokeAsync<TValue>(identifier, cancellationToken, args);
    }
#pragma warning restore BL0016
}
