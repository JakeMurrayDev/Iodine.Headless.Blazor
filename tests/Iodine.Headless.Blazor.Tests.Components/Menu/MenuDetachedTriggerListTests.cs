using System.Text.Json;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

// Family tests use the project's root namespace (tests/Iodine.Headless.Blazor.Tests.Components/CONTEXT.md).
namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// L2, issue 546: the list handle of a menu trigger connected through a handle (<see cref="MenuDetachedListHost"/>). The keys a
/// trigger's `composite` handle acts on are the list's only once that handle joined the session of the menu's root, which the
/// module reads at the attach; the trigger renders first with its handle's inert store, which has no list.
/// </summary>
public sealed class MenuDetachedTriggerListTests : BunitContext
{
    private const string CompositePath = "./_content/Iodine.Headless.Blazor/js/composite.js";
    private const string InteractionsPath = "./_content/Iodine.Headless.Blazor/js/interactions.js";

    private readonly BunitJSModuleInterop composite;
    private readonly BunitJSModuleInterop compositeHandle;
    private readonly BunitJSModuleInterop interactions;

    public MenuDetachedTriggerListTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        Services.AddIodineHeadlessBlazor();
        composite = JSInterop.SetupModule(CompositePath);
        compositeHandle = composite.SetupModule("attach", _ => true);
        compositeHandle.SetupVoid("update", _ => true).SetVoidResult();
        compositeHandle.SetupVoid("dispose", _ => true).SetVoidResult();
        interactions = JSInterop.SetupModule(InteractionsPath);
        BunitJSModuleInterop interactionsHandle = interactions.SetupModule("attach", _ => true);
        interactionsHandle.SetupVoid("update", _ => true).SetVoidResult();
        interactionsHandle.SetupVoid("dispose", _ => true).SetVoidResult();
    }

    [Fact(DisplayName = "port: a trigger connected through a handle and rendered before its root joins the root's list once")]
    [Trait("Requirement", "PSH-STR-05")]
    [Trait("Requirement", "MNU-STR-02")]
    public void A_detached_trigger_rendered_before_its_root_joins_the_roots_list_once()
    {
        IRenderedComponent<MenuDetachedListHost> cut = Render<MenuDetachedListHost>();
        string element = TriggerElement();

        cut.WaitForAssertion(() =>
        {
            JSRuntimeInvocation attach = Assert.Single(AttachesOf(composite, element));
            Assert.Equal(TriggerSessionOf(element), ListSessionOf(attach));
        });
    }

    [Fact(DisplayName = "port: a trigger connected through a handle joins the list of the root that replaces its root")]
    [Trait("Requirement", "PSH-STR-05")]
    [Trait("Requirement", "PSH-STA-36")]
    public void A_detached_trigger_joins_the_list_of_the_root_that_replaces_its_root()
    {
        IRenderedComponent<MenuDetachedListHost> cut = Render<MenuDetachedListHost>();
        string element = TriggerElement();

        cut.WaitForAssertion(() => Assert.NotEmpty(AttachesOf(composite, element)));
        string first = TriggerSessionOf(element);

        cut.Render(p => p.Add(x => x.Second, true));

        cut.WaitForAssertion(() =>
        {
            string second = TriggerSessionOf(element);
            Assert.NotEqual(first, second);
            JSRuntimeInvocation last = AttachesOf(composite, element)[^1];
            Assert.Equal(second, ListSessionOf(last));
            // The handle in the first root's session is gone: every attach but the last was disposed.
            Assert.Equal(AttachesOf(composite, element).Length - 1, compositeHandle.Invocations["dispose"].Count);
        });
    }

    // The held runtime is a test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016
    [Fact(DisplayName = "port: a trigger connected through a handle whose root is replaced while its list handle attaches joins the new root's list")]
    [Trait("Requirement", "PSH-STR-05")]
    [Trait("Requirement", "PSH-STA-36")]
    public async Task A_detached_trigger_whose_root_is_replaced_during_the_attach_joins_the_new_roots_list()
    {
        HeldAttachRuntime runtime = new(JSInterop.JSRuntime, "composite.js", dispatcher: () => Renderer.Dispatcher);
        Services.AddSingleton<IJSRuntime>(runtime);
        IRenderedComponent<MenuDetachedListHost> cut = Render<MenuDetachedListHost>();
        await runtime.WaitForHeldAttachAsync(options => options.Contains("\"list\":{", StringComparison.Ordinal));
        string element = TriggerElement();
        string first = TriggerSessionOf(element);

        cut.Render(p => p.Add(x => x.Second, true));
        runtime.Release();

        cut.WaitForAssertion(() =>
        {
            string second = TriggerSessionOf(element);
            Assert.NotEqual(first, second);
            Assert.Equal([first, second], AttachesOf(composite, element).Select(ListSessionOf));
            Assert.Single(compositeHandle.Invocations["dispose"]);
        });
    }
#pragma warning restore BL0016

    // The trigger's element, as its `interactions` handle names it: bUnit's markup does not show the trigger's capture.
    private string TriggerElement() =>
        ((ElementReference)interactions.Invocations["attach"]
            .First(i => ((string)i.Arguments[1]!).Contains("\"triggerId\":\"detached\"", StringComparison.Ordinal))
            .Arguments[0]!).Id;

    private static JSRuntimeInvocation[] AttachesOf(BunitJSModuleInterop module, string element) =>
        [.. module.Invocations["attach"].Where(i => i.Arguments[0] is ElementReference attached && string.Equals(attached.Id, element, StringComparison.Ordinal))];

    // The session of the list a composite attach joins, or null for a handle that joins no list.
    private static string? ListSessionOf(JSRuntimeInvocation attach)
    {
        JsonElement options = JsonDocument.Parse((string)attach.Arguments[1]!).RootElement;
        return options.TryGetProperty("list", out JsonElement list) && list.ValueKind == JsonValueKind.Object && options.TryGetProperty("sessionToken", out JsonElement token)
            ? token.GetString()
            : null;
    }

    // The session the trigger's `interactions` handle attached to last: its root's.
    private string TriggerSessionOf(string element) =>
        JsonDocument.Parse((string)AttachesOf(interactions, element)[^1].Arguments[1]!).RootElement.GetProperty("sessionToken").GetString()!;
}
