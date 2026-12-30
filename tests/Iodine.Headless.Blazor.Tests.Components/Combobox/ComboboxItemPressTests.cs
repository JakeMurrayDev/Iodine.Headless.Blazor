using System.Text.Json;
using Bunit;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.JSInterop;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests.Components;

// ADR 04 Amendments 2026-12-29, "C# has the last word on a press on an item". Blazor uses an element again for another item where the application
// sets no `@key`, so by its click a press can be on another item than the page showed as the button went down. The page's half is in combobox.test.ts,
// the rows are in combobox.keys.spec.ts.
/// <summary>What the click of a press on an item chooses at L2, with renders the page has not acknowledged.</summary>
public sealed class ComboboxItemPressTests : IDisposable
{
    private const string ItemSelector = "[role=option], [role=gridcell]";

    private static readonly IReadOnlyList<string> s_noTags = [];

    private readonly ComboboxTestContext test = new();

    private readonly List<string> clicked = [];

    /// <summary>Initializes a new instance of the <see cref="ComboboxItemPressTests"/> class.</summary>
    public ComboboxItemPressTests() => test.Context.Services.AddSingleton<IJSRuntime>(new ServerShapedRuntime(test.Context.JSInterop.JSRuntime));

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Theory(DisplayName = "port: on Server a press chooses nothing where its element holds another item by the click, on either side of the page's acknowledgement")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task A_press_chooses_nothing_where_its_element_holds_another_item(bool autocomplete, bool onTheWay)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Bern", "Lima", "Oslo"], autocomplete);
        string id = IdOf(screen, 1);

        // The list is filtered to two items, so the second element shows the third one.
        if (onTheWay)
        {
            await screen.Instance.BeforeTheAcknowledgementAsync(["Lima", "Lima Norte"], () => Press(id, 1));
        }
        else
        {
            await screen.InvokeAsync(() => Press(id, 1));
            await screen.Instance.BeforeTheAcknowledgementAsync(["Lima", "Lima Norte"], static () => { });
        }

        await ClickAsync(screen, 1);

        Assert.Equal((string.Empty, 0), (Chosen<string>(screen), clicked.Count));
    }

    [Theory(DisplayName = "port: on Server a press behind the page's acknowledgement chooses the item its element holds since")]
    [Trait("Requirement", "CMB-PTR-04")]
    [Trait("Coverage", "release-readiness")]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_press_behind_the_acknowledgement_chooses_the_new_item(bool autocomplete)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Bern", "Lima", "Oslo"], autocomplete);
        string id = IdOf(screen, 1);

        await screen.Instance.BeforeTheAcknowledgementAsync(["Lima", "Lima Norte"], static () => { });
        await screen.InvokeAsync(() => Press(id, 1));
        await ClickAsync(screen, 1);

        Assert.Equal((autocomplete ? string.Empty : "Lima Norte", "Lima Norte"), (Chosen<string>(screen), Assert.Single(clicked)));
    }

    // The page clicks the one element that shows the pressed item by then. It says so, since such a click looks like an application's own.
    [Theory(DisplayName = "port: on Server the page's click for a press chooses the pressed item in the element that holds it by then, and no other item with its text")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData("Lima PE", true, "Lima PE")]
    [InlineData("Lima PE", false, "Lima PE")]
    [InlineData("Lima US", true, "")]
    [InlineData("Lima US", false, "")]
    public async Task The_pages_click_chooses_the_pressed_item(string first, bool onTheWay, string expected)
    {
        City[] cities = [new("Bern", "CH"), new("Lima", "PE"), new("Oslo", "NO")];
        IRenderedComponent<BusyScreen<IReadOnlyList<City>>> screen = Screen<City>(cities);
        (string pressed, string other) = (IdOf(screen, 1), IdOf(screen, 0));
        City[] next = [new(first[..4], first[5..]), new("Rome", "IT")];

        if (onTheWay)
        {
            await screen.Instance.BeforeTheAcknowledgementAsync(next, () => Press(pressed, 1));
        }
        else
        {
            await screen.InvokeAsync(() => Press(pressed, 1));
            await screen.Instance.BeforeTheAcknowledgementAsync(next, static () => { });
        }

        await screen.InvokeAsync(() => End(other, 1));
        await ClickAsync(screen, 0, detail: 0);

        Assert.Equal(expected, Chosen<City>(screen));
    }

    [Fact(DisplayName = "port: on Server a press on an item whose element is on its way out chooses the element that shows it by then")]
    [Trait("Requirement", "CMB-PTR-04")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_press_on_an_element_on_its_way_out_chooses_the_one_that_shows_the_item()
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Bern", "Lima", "Oslo"]);
        (string pressed, string other) = (IdOf(screen, 2), IdOf(screen, 0));

        await screen.Instance.BeforeTheAcknowledgementAsync(["Oslo"], () => Press(pressed, 1));
        await screen.InvokeAsync(() => End(other, 1));
        await ClickAsync(screen, 0, detail: 0);

        Assert.Equal("Oslo", Chosen<string>(screen));
    }

    // A record, or a class the root compares, made anew by each render of the application.
    [Theory(DisplayName = "port: on Server a new object that equals the old one is the same item")]
    [Trait("Requirement", "CMB-PTR-04")]
    [Trait("Coverage", "release-readiness")]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_new_object_that_equals_the_old_one_is_the_same_item(bool onTheWay)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<City>>> records = Screen<City>([new("Bern", "CH"), new("Lima", "PE")]);
        await PressAndClickAsync(records, [new("Bern", "CH"), new("Lima", "PE")], onTheWay, changed: true);
        IRenderedComponent<BusyScreen<IReadOnlyList<Place>>> compared = Screen<Place>([new("Bern"), new("Lima")], equal: static (item, value) => item.Name == value.Name);
        await PressAndClickAsync(compared, [new("Bern"), new("Lima")], onTheWay, changed: true);

        Assert.Equal(("Lima PE", "Lima"), (Chosen<City>(records), Chosen<Place>(compared)));
    }

    // Nothing compares such objects by what they hold. The page's text does, as before.
    [Theory(DisplayName = "port: on Server plain objects made anew by each render are the same item while the page shows the same text")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData(false, true, "Lima")]
    [InlineData(true, true, "")]
    [InlineData(false, false, "")]
    public async Task Plain_objects_made_anew_are_the_same_item_while_the_text_is(bool changed, bool anew, string expected)
    {
        Place[] places = [new("Bern"), new("Lima"), new("Lima")];
        IRenderedComponent<BusyScreen<IReadOnlyList<Place>>> screen = Screen<Place>(places);
        Place[] next = anew ? [new("Bern"), new("Lima")] : [places[1], places[2]];

        await PressAndClickAsync(screen, next, onTheWay: false, changed);

        Assert.Equal(expected, Chosen<Place>(screen));
    }

    // A list inside or a changed field makes the new object of a search another one, and so does another price in a value type.
    [Theory(DisplayName = "port: on Server records and value types made anew by each render are the same item while the page shows the same text")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData("a list", false, true)]
    [InlineData("a list", true, true)]
    [InlineData("a field", false, true)]
    [InlineData("a field", true, false)]
    [InlineData("a value type", false, true)]
    [InlineData("a value type", true, false)]
    public async Task Records_made_anew_are_the_same_item_while_the_text_is(string kind, bool autocomplete, bool keyed)
    {
        if (kind == "a value type")
        {
            await RunAsync<Seat>([new("Ann", 1), new("Bob", 1)], [new("Ann", 2), new("Bob", 2)], static seat => seat.Name);
        }
        else
        {
            bool list = kind == "a list";
            await RunAsync<Person>([Load("Ann", list, 1), Load("Bob", list, 1)], [Load("Ann", list, 2), Load("Bob", list, 2)], static person => person.Name);
        }

        Assert.Equal("Bob", Assert.Single(clicked));

        async Task RunAsync<T>(IReadOnlyList<T> items, IReadOnlyList<T> next, Func<T, object> key)
        {
            IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen = Screen(items, autocomplete, template: new(keyed ? key : null));
            await PressAndClickAsync(screen, next, onTheWay: false, changed: false);
            Assert.Equal(autocomplete ? string.Empty : "Bob", Chosen<T>(screen));
        }
    }

    [Theory(DisplayName = "port: on Server a record with the same text chooses nothing where the text was another one meanwhile, the pressed one is still in the list, or the page doesn't show it yet")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData("another text")]
    [InlineData("still in the list")]
    [InlineData("on its way")]
    public async Task A_record_with_the_same_text_is_another_item(string where)
    {
        Person[] people = [Load("Ann", true, 1), Load("Bob", true, 1), Load("Bob", true, 1)];
        IRenderedComponent<BusyScreen<IReadOnlyList<Person>>> screen = Screen<Person>(people);
        Person[] next = where == "still in the list" ? [people[1], people[2]] : [Load("Ann", true, 2), Load("Bob", true, 2)];
        if (where == "on its way")
        {
            await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
            AngleSharp.Dom.IElement element = screen.FindAll(ItemSelector)[1];
            Task click = Task.CompletedTask;
            await screen.Instance.BeforeTheAcknowledgementAsync(next, () => click = element.ClickAsync(new MouseEventArgs { Detail = 1 }));
            await click;
        }
        else
        {
            await PressAndClickAsync(screen, next, onTheWay: false, changed: where == "another text");
        }

        Assert.Equal((string.Empty, 0), (Chosen<Person>(screen), clicked.Count));
    }

    // An id is never made anew: another one is another item, whatever its text is.
    [Fact(DisplayName = "port: on Server an item with another string, number or Guid is another item, also with the same text")]
    [Trait("Requirement", "CMB-PTR-04")]
    public async Task An_item_with_another_id_is_another_item()
    {
        await RunAsync(["a", "b"], ["a", "c"]);
        await RunAsync([1, 2], [1, 3]);
        await RunAsync<int?>([1, 2], [1, 3]);
        await RunAsync([new Guid(1, 0, 0, new byte[8]), new Guid(2, 0, 0, new byte[8])], [new Guid(1, 0, 0, new byte[8]), new Guid(3, 0, 0, new byte[8])]);

        Assert.Empty(clicked);

        async Task RunAsync<T>(IReadOnlyList<T> items, IReadOnlyList<T> next) => await PressAndClickAsync(Screen(items), next, onTheWay: false, changed: false);
    }

    // The items above it left the list, so the page clicks the pressed element where it is by then.
    [Theory(DisplayName = "port: on Server the page's click chooses a record made anew in the pressed element, and none in another one")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData(true, "Bob")]
    [InlineData(false, "")]
    public async Task The_pages_click_chooses_a_record_made_anew_in_its_element(bool keyed, string expected)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<Person>>> screen = Screen<Person>([Load("Ann", true, 1), Load("Bob", true, 1)], template: new(keyed ? static person => person.Name : null));
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        await screen.Instance.BeforeTheAcknowledgementAsync([Load("Bob", true, 2)], static () => { });
        await screen.InvokeAsync(() => End(IdOf(screen, 0), 1));
        await ClickAsync(screen, 0, detail: 0);

        Assert.Equal(expected, Chosen<Person>(screen));
    }

    // Bern leaves the list. With a `@key` an id by the position goes to the next item, without one an id by the value moves up an element.
    [Theory(DisplayName = "port: on Server a press is on the item the page shows under its id, also where a render has given the id to another one")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData("position", true, "page")]
    [InlineData("position", false, "page")]
    [InlineData("position", true, "browser")]
    [InlineData("position", false, "browser")]
    [InlineData("value", true, "page")]
    [InlineData("value", false, "page")]
    [InlineData("value", true, "browser")]
    [InlineData("value", false, "browser")]
    public async Task A_press_is_on_the_item_the_page_shows_under_its_id(string idBy, bool onTheWay, string clicks)
    {
        bool byPosition = idBy == "position";
        Template<string> template = new(byPosition ? static item => item : null, byPosition ? static (_, i) => $"option-{i}" : static (item, _) => $"option-{item}");
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Bern", "Lima", "Oslo", "Rome", "Paris"], template: template);
        string pressed = IdOf(screen, 2);
        if (!onTheWay)
        {
            await screen.InvokeAsync(() => Press(pressed, 1));
        }

        await screen.Instance.BeforeTheAcknowledgementAsync(["Lima", "Oslo", "Rome", "Paris"], () =>
        {
            if (onTheWay)
            {
                Press(pressed, 1);
            }
        });

        // The page finds Oslo again, with its element's new id. A finger that moves on while it is down gets the browser's click, on the element
        // it pressed: that is Oslo's with a `@key`, and Rome's without one.
        if (clicks == "page")
        {
            await screen.InvokeAsync(() => End(IdOf(screen, 1), 1));
            await ClickAsync(screen, 1, detail: 0);
        }
        else
        {
            await screen.InvokeAsync(() => End(null, 1, changed: true));
            await ClickAsync(screen, byPosition ? 1 : 2);
        }

        Assert.Equal(clicks == "page" || byPosition ? "Oslo" : string.Empty, Chosen<string>(screen));
    }

    [Fact(DisplayName = "port: on Server a press on an item that leaves the list is no press on the next one, which gets its id")]
    [Trait("Requirement", "CMB-PTR-04")]
    public async Task A_press_on_an_item_that_leaves_is_none_on_the_next_one()
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Bern", "Lima"], template: new(static item => item, static (_, i) => $"option-{i}"));
        await screen.InvokeAsync(() => Press("option-0", 1));
        await screen.Instance.BeforeTheAcknowledgementAsync(["Lima"], static () => { });
        await ClickAsync(screen, 0);

        Assert.Equal(string.Empty, Chosen<string>(screen));
    }

    [Theory(DisplayName = "port: on Server a press on an item in a group, in a row or of a root of several values chooses that item or none")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData(typeof(ComboboxGroup<string>), false)]
    [InlineData(typeof(ComboboxRow), false)]
    [InlineData(null, true)]
    public async Task A_press_in_another_kind_of_list_chooses_that_item_or_none(Type? around, bool multiple)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Bern", "Lima", "Oslo"], template: new(Around: around, Multiple: multiple));

        await PressAndClickAsync(screen, ["Bern", "Oslo", "Rome"], onTheWay: false, changed: true);
        Assert.Empty(clicked);
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 2));
        await ClickAsync(screen, 1);

        Assert.Equal("Oslo", Assert.Single(clicked));
    }

    [Theory(DisplayName = "port: on Server the page's click is on the item it shows under the id it names, also where a render on its way gives that id to another one")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData("position", "Oslo")]
    [InlineData("value", "")]
    public async Task The_pages_click_is_on_the_item_it_shows(string idBy, string expected)
    {
        bool byPosition = idBy == "position";
        Template<string> template = new(byPosition ? static item => item : null, byPosition ? static (_, i) => $"option-{i}" : static (item, _) => $"option-{item}");
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Bern", "Lima", "Oslo", "Rome", "Paris"], template: template);
        await screen.InvokeAsync(() => Press(IdOf(screen, 2), 1));
        await screen.Instance.BeforeTheAcknowledgementAsync(["Lima", "Oslo", "Rome", "Paris"], static () => { });
        AngleSharp.Dom.IElement again = screen.FindAll(ItemSelector)[1];
        Task click = Task.CompletedTask;

        // Lima leaves the list too: without a `@key` the second element is Rome's once that render arrives.
        await screen.Instance.BeforeTheAcknowledgementAsync(["Oslo", "Rome", "Paris"], () =>
        {
            End(again.Id, 1);
            click = again.ClickAsync(new MouseEventArgs { Detail = 0 });
        });
        await click;

        Assert.Equal(expected, Chosen<string>(screen));
    }

    // C# knows such items by their elements only, which Blazor uses again. The text is what tells them apart.
    [Theory(DisplayName = "port: on Server an item without a value runs its command while the page shows the same text, and no other one's")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task An_item_without_a_value_runs_its_own_command(bool autocomplete, bool changed)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> names = Screen<string>(["Send", "Save"], autocomplete, template: new(HasValue: false));
        await PressAndClickAsync(names, ["Send", changed ? "Delete all" : "Save"], onTheWay: false, changed);
        IRenderedComponent<BusyScreen<IReadOnlyList<int>>> numbers = Screen<int>([1, 2], autocomplete, template: new(HasValue: false));
        await PressAndClickAsync(numbers, [1, changed ? 3 : 2], onTheWay: false, changed);

        Assert.Equal(changed ? [] : ["Save", "2"], clicked);
    }

    // The page can't tell yet: the render reaches it behind the click. C#'s question reaches it behind that render.
    [Theory(DisplayName = "port: on Server a click on an item without a value ahead of a render on its way runs its command once the page shows the same text behind that render, and no other one's")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task A_click_ahead_of_a_render_runs_the_command_the_page_still_shows(bool autocomplete, bool keyed)
    {
        await RunAsync<string>(["Send", "Save"], keyed ? ["Save", "Rename"] : ["Send", "Delete all"]);
        await RunAsync<int>([1, 2], keyed ? [2, 3] : [1, 3]);

        Assert.Equal(keyed ? ["Save", "2"] : [], clicked);

        async Task RunAsync<T>(IReadOnlyList<T> items, IReadOnlyList<T> next)
            where T : notnull
        {
            int ran = clicked.Count;
            JSRuntimeInvocationHandler<string?> answer = Question();
            IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen = Screen(items, autocomplete, template: new(keyed ? static item => item : null, HasValue: false));
            await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
            Task click = await ClickAheadAsync(screen, 1, next);
            Assert.Equal((1, ran), (Assert.Single(Assert.Single(answer.Invocations).Arguments), clicked.Count));

            answer.SetResult(keyed ? "yes" : null);
            await click;
        }
    }

    // A command that was in another element as the button went down: the page clicks where it finds the text.
    [Theory(DisplayName = "port: on Server the page's click on an item without a value asks as the browser's does")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData(true, "yes", "Save")]
    [InlineData(true, null, "")]
    [InlineData(false, "yes", "Save")]
    [InlineData(false, null, "")]
    public async Task The_pages_click_on_a_command_asks_too(bool known, string? page, string expected)
    {
        JSRuntimeInvocationHandler<string?> answer = Question();
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Send", "Save"], template: new(HasValue: false));
        string pressed = IdOf(screen, 1);
        if (known)
        {
            await screen.InvokeAsync(() => Press(pressed, 1));
        }

        await screen.Instance.BeforeTheAcknowledgementAsync(["Save"], () =>
        {
            if (!known)
            {
                Press(pressed, 1);
            }
        });
        await screen.InvokeAsync(() => End(IdOf(screen, 0), 1));
        Task click = await ClickAheadAsync(screen, 0, page is null ? ["Delete all"] : ["Save"], detail: 0);
        Assert.Empty(clicked);
        answer.SetResult(page);
        await click;

        Assert.Equal(expected, string.Concat(clicked));
    }

    [Theory(DisplayName = "port: on Server C# asks the page nothing about an item with a value, one no render is on its way to, a disabled one, Enter and an application's click")]
    [Trait("Requirement", "CMB-PTR-04")]
    [Trait("Coverage", "release-readiness")]
    [InlineData("value")]
    [InlineData("shown")]
    [InlineData("disabled")]
    [InlineData("Enter")]
    [InlineData("application")]
    public async Task C_asks_nothing_it_knows(string act)
    {
        JSRuntimeInvocationHandler<string?> answer = Question();
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Send", "Save"], template: new(static item => item, HasValue: act == "value", Disabled: act == "disabled"));
        if (act is not "Enter" and not "application")
        {
            await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        }

        if (act == "Enter")
        {
            await screen.InvokeAsync(() => test.TwinOf(ComboboxTwin.InputPart).OnSelectionEvent($$"""{"event":{{ComboboxTestContext.Key("Enter")}}}"""));
        }

        if (act == "shown")
        {
            await ClickAsync(screen, 1);
        }
        else
        {
            await await ClickAheadAsync(screen, 1, ["Save", "Rename"], detail: act is "Enter" or "application" ? 0 : 1);
        }

        Assert.Equal((0, act == "disabled" ? string.Empty : "Save"), (answer.Invocations.Count, string.Concat(clicked)));
    }

    // The interop fails a call whose circuit has gone, and the watch cancels one the connection lost. An input that has gone can't ask.
    [Theory(DisplayName = "port: on Server a press whose question gets no answer runs nothing, then or later, and the next press runs its command")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData("lost")]
    [InlineData("no circuit")]
    [InlineData("no input")]
    public async Task A_press_without_an_answer_runs_nothing(string why)
    {
        JSRuntimeInvocationHandler<string?> answer = Question();
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Send", "Save"], template: new(HasValue: false));
        ComboboxStore store = screen.FindComponent<ComboboxRoot<string>>().Instance.Store;
        Func<int, Task<bool>>? ask = store.AskItemPress;
        store.AskItemPress = why == "no input" ? null : ask;
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        Task click = await ClickAheadAsync(screen, 1, ["Send", "Delete all"]);
        if (why == "no circuit")
        {
            answer.SetException(new JSDisconnectedException("The circuit has gone."));
        }
        else
        {
            answer.SetCanceled();
        }

        await click;
        Assert.Empty(clicked);
        store.AskItemPress = ask;
        JSRuntimeInvocationHandler<string?> next = Question();
        await screen.InvokeAsync(() => Press(IdOf(screen, 0), 2));
        click = await ClickAheadAsync(screen, 0, ["Send", "Delete all"]);
        next.SetResult("yes");
        await click;

        Assert.Equal("Send", Assert.Single(clicked));
    }

    [Theory(DisplayName = "port: on Server what comes behind a press that waits for the page's answer comes behind its command")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData("yes")]
    [InlineData(null)]
    public async Task What_comes_behind_a_waiting_press_comes_behind_its_command(string? page)
    {
        JSRuntimeInvocationHandler<string?> answer = Question();
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Send", "Save"], template: new(HasValue: false));
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        Task click = await ClickAheadAsync(screen, 1, ["Send", "Save"]);

        // The page asks behind each such click whether C# is done with it: the keys and the submissions behind the press wait for that.
        await screen.InvokeAsync(() => test.TwinOf(ComboboxTwin.InputPart).OnKeysWait("""{"event":null,"number":9,"text":8}"""));
        Task next = Task.CompletedTask;
        await screen.InvokeAsync(() => { next = screen.FindAll(ItemSelector)[0].ClickAsync(new MouseEventArgs()); });
        Assert.Equal((0, 0), (clicked.Count, KeyAck()));

        answer.SetResult(page);
        await Task.WhenAll(click, next);

        Assert.Equal(page is null ? ["Send"] : ["Save", "Send"], clicked);
        screen.WaitForAssertion(() => Assert.Equal(9, KeyAck()));

        int KeyAck() => test.Snap(test.ComboboxHandle, "update").Select(static call => JsonDocument.Parse((string)call.Arguments[0]!).RootElement).Select(static options => options.TryGetProperty("keyAck", out JsonElement ack) ? ack.GetInt32() : 0).DefaultIfEmpty().Max();
    }

    [Theory(DisplayName = "port: on Server a press behind one that waits for the page's answer goes by its own answer, and each runs its command once")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData("yes", "yes", 0, "Save, Send")]
    [InlineData(null, "yes", 0, "Send")]
    [InlineData("yes", null, 0, "Save")]
    [InlineData("yes", "yes", 1, "Save, Save")]
    public async Task Each_press_goes_by_its_own_answer(string? first, string? second, int index, string expected)
    {
        await PressTwiceAsync(new(HasValue: false), first, second, index);

        Assert.Equal(expected, string.Join(", ", clicked));
    }

    // The page shows the list until C# has closed it, so a double click is two presses there.
    [Theory(DisplayName = "port: on Server a press behind a command that waited for the page's answer runs nothing where that command closed the list, as in WebAssembly")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData("yes", 1, "Save")]
    [InlineData("yes", 0, "Save")]
    [InlineData(null, 1, "Save")]
    [InlineData(null, 0, "Send")]
    public async Task A_press_behind_a_command_that_closes_the_list_runs_nothing(string? first, int index, string expected)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = await PressTwiceAsync(new(HasValue: false, Popup: true), first, "yes", index);

        Assert.Equal(expected, string.Join(", ", clicked));
        Assert.False(screen.FindComponent<ComboboxRoot<string>>().Instance.Store.IsOpen);
    }

    // The page asks nothing here, so the first click has closed the list by the second one, which the page still sends from it.
    [Theory(DisplayName = "port: a second click on an item whose first click closed the list does nothing, the application's onclick included")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData(false, 1)]
    [InlineData(false, 0)]
    [InlineData(true, 1)]
    [InlineData(true, 0)]
    public async Task A_second_click_behind_the_close_does_nothing(bool hasValue, int second)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = await ClickTwiceAsync(new(HasValue: hasValue, Popup: true), second);

        Assert.Equal((hasValue ? "Save" : string.Empty, false), (Chosen<string>(screen), screen.FindComponent<ComboboxRoot<string>>().Instance.Store.IsOpen));
        Assert.Equal(["Save"], clicked);
    }

    [Theory(DisplayName = "port: each click on an item runs its command where the list stays open")]
    [Trait("Requirement", "CMB-PTR-04")]
    [Trait("Coverage", "release-readiness")]
    [InlineData(1, "Save, Save")]
    [InlineData(0, "Save, Send")]
    public async Task Each_click_runs_in_a_list_that_stays_open(int second, string expected)
    {
        await ClickTwiceAsync(new(HasValue: false), second);

        Assert.Equal(expected, string.Join(", ", clicked));
    }

    [Theory(DisplayName = "port: on Server a press that waits for the page's answer runs its command once where the list has closed by then, and none where the page says no")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData("yes", "Save")]
    [InlineData(null, "")]
    public async Task A_press_waits_behind_a_list_that_closes(string? page, string expected)
    {
        JSRuntimeInvocationHandler<string?> answer = Question();
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Send", "Save"], template: new(HasValue: false, Popup: true));
        ComboboxStore<string> store = screen.FindComponent<ComboboxRoot<string>>().Instance.Store;
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        Task click = await ClickAheadAsync(screen, 1, ["Send", "Save"]);
        await screen.InvokeAsync(() => store.RequestOpenAsync(false, new OpenChangeEventDetails(EventReason.None, null)));
        Assert.Equal((false, 0), (store.IsOpen, clicked.Count));
        answer.SetResult(page);
        await click;

        Assert.Equal((expected, false), (string.Join(", ", clicked), store.IsOpen));
    }

    [Fact(DisplayName = "port: on Server a click behind a command that waited for the page's answer doesn't wait until the application has saved the change")]
    [Trait("Requirement", "CMB-PTR-04")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_click_does_not_wait_for_the_save_of_the_one_before()
    {
        TaskCompletionSource saved = new();
        JSRuntimeInvocationHandler<string?> answer = Question();
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Send", "Save"], template: new(HasValue: false, Chosen: "Rome", Save: () => saved.Task));
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        Task click = await ClickAheadAsync(screen, 1, ["Send", "Save"]);
        Task next = Task.CompletedTask;
        await screen.InvokeAsync(() => { next = screen.FindAll(ItemSelector)[0].ClickAsync(new MouseEventArgs()); });
        answer.SetResult("yes");

        screen.WaitForAssertion(() => Assert.Equal((2, ""), (clicked.Count, Chosen<string>(screen))));
        Assert.Equal(["Save", "Send"], clicked);
        saved.SetResult();
        await Task.WhenAll(click, next);
    }

    // A phone's keyboard composes its words, so the page keeps none of them until C# has answered the press.
    [Fact(DisplayName = "port: on Server a text typed behind a press that waits for the page's answer is there after its command, which empties the input")]
    [Trait("Requirement", "CMB-PTR-04")]
    [Trait("Coverage", "release-readiness")]
    public async Task A_text_behind_a_waiting_press_stays()
    {
        JSRuntimeInvocationHandler<string?> answer = Question();
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Send", "Save"], template: new(HasValue: false));
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        Task click = await ClickAheadAsync(screen, 1, ["Send", "Save"]);
        await screen.InvokeAsync(() => test.TwinOf(ComboboxTwin.InputPart).OnInputChange($$"""{"text":"x","typed":true,"composing":false,"seq":1,"event":{{ComboboxTestContext.InputEvent}}}"""));
        answer.SetResult("yes");
        await click;

        Assert.Equal(("Save", "x"), (Assert.Single(clicked), screen.FindComponent<ComboboxRoot<string>>().Instance.Store.State.InputValue));
    }

    [Theory(DisplayName = "port: on Server the command the page confirms is the one of the click, also where its item has left the list or got another command by the answer")]
    [Trait("Requirement", "CMB-PTR-04")]
    [Trait("Coverage", "release-readiness")]
    [InlineData("left")]
    [InlineData("another")]
    public async Task The_command_is_the_one_of_the_click(string by)
    {
        JSRuntimeInvocationHandler<string?> answer = Question();
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Send", "Save"], template: new(HasValue: false));
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        Task click = await ClickAheadAsync(screen, 1, ["Send", "Save"]);
        await screen.Instance.BeforeTheAcknowledgementAsync(by == "left" ? ["Send"] : ["Send", "Delete all"], static () => { });
        answer.SetResult("yes");
        await click;

        Assert.Equal("Save", Assert.Single(clicked));
    }

    [Theory(DisplayName = "port: on Server a command that waited for the page's answer clears the value, but not of a read-only root")]
    [Trait("Requirement", "CMB-PTR-04")]
    [InlineData(false, "")]
    [InlineData(true, "Rome")]
    public async Task A_command_behind_the_answer_selects_as_at_once(bool readOnly, string expected)
    {
        JSRuntimeInvocationHandler<string?> answer = Question();
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Send", "Save"], template: new(HasValue: false, ReadOnly: readOnly, Chosen: "Rome"));
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        Task click = await ClickAheadAsync(screen, 1, ["Send", "Save"]);
        Assert.Equal("Rome", Chosen<string>(screen));
        answer.SetResult("yes");
        await click;

        Assert.Equal(("Save", expected), (Assert.Single(clicked), Chosen<string>(screen)));
    }

    [Fact(DisplayName = "port: on Server the failure of a command that waited for the page's answer reaches the application once")]
    [Trait("Requirement", "CMB-PTR-04")]
    public async Task A_failure_behind_the_answer_reaches_the_application_once()
    {
        JSRuntimeInvocationHandler<string?> answer = Question();
        Template<string> template = new(HasValue: false, Run: static _ => throw new InvalidOperationException("The command failed."));
        IRenderedComponent<RecordingErrorBoundary> boundary = test.Context.Render<RecordingErrorBoundary>(p => p
            .AddChildContent<BusyScreen<IReadOnlyList<string>>>(b => b
                .Add(x => x.Value, ["Send", "Save"])
                .Add(x => x.ChildContent, busy => Combobox(busy.Value, null, template))));
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = boundary.FindComponent<BusyScreen<IReadOnlyList<string>>>();
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        Task click = await ClickAheadAsync(screen, 1, ["Send", "Save"]);
        Assert.Empty(boundary.Instance.Errors);
        answer.SetResult("yes");
        await click;
        await boundary.InvokeAsync(static () => { });

        Assert.Equal("The command failed.", Assert.Single(boundary.Instance.Errors).Message);
    }

    // Blazor sends nothing again after a connection that dropped and came back. The page names the press again ahead of its click.
    [Fact(DisplayName = "port: on Server a press that was lost with the connection chooses nothing, and the next one chooses its item")]
    [Trait("Requirement", "CMB-PTR-04")]
    public async Task A_press_that_was_lost_chooses_nothing()
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Bern", "Lima"]);
        string id = IdOf(screen, 1);

        await screen.InvokeAsync(() => End(null, 7));
        await ClickAsync(screen, 1);
        string lost = Chosen<string>(screen);
        await screen.InvokeAsync(() => Press(id, 8));
        await ClickAsync(screen, 1);

        Assert.Equal((string.Empty, "Lima"), (lost, Chosen<string>(screen)));
    }

    // A press released elsewhere has no click. What comes behind it is no press of the page's.
    [Theory(DisplayName = "port: on Server Enter, an application's click and a press on another item choose what the item holds, also behind a press without a click")]
    [Trait("Requirement", "CMB-PTR-04")]
    [Trait("Coverage", "release-readiness")]
    [InlineData("Enter")]
    [InlineData("application")]
    [InlineData("another item")]
    public async Task What_is_no_press_on_the_item_chooses_what_it_holds(string act)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Bern", "Lima", "Oslo"]);
        string id = IdOf(screen, 1);
        await screen.InvokeAsync(() => Press(id, 1));
        await screen.Instance.BeforeTheAcknowledgementAsync(["Lima", "Rome"], static () => { });

        if (act == "Enter")
        {
            await screen.InvokeAsync(() => test.TwinOf(ComboboxTwin.InputPart).OnSelectionEvent($$"""{"event":{{ComboboxTestContext.Key("Enter")}}}"""));
        }

        await ClickAsync(screen, act == "another item" ? 0 : 1, detail: act == "another item" ? 1 : 0);

        Assert.Equal(act == "another item" ? "Lima" : "Rome", Chosen<string>(screen));
    }

    [Fact(DisplayName = "port: the value and the id the page shows in an item follow the renders it has acknowledged, one by one")]
    [Trait("Requirement", "CMB-PTR-04")]
    public void The_value_the_page_shows_follows_the_acknowledged_renders()
    {
        ComboboxShownValue<string> shown = default;
        (string own, int id) = ("a", 1);
        List<string> seen = [];
        See();
        shown.StartRender();
        See();
        Change("b");
        shown.StartRender();
        shown.StartRender();

        // `c` was replaced before a render drew it.
        Change("c");
        Change("d");
        shown.StartRender();
        See();
        for (int i = 0; i < 4; i++)
        {
            shown.EndRender();
            See();
        }

        shown.StartRender();
        See();
        shown.EndRender();
        Change("e");
        See();
        shown.StartRender();
        shown.EndRender();
        See();

        // Another id with the same value, on its way at another one's change, and a value ahead of the render that brings the id.
        ChangeId();
        See();
        shown.StartRender();
        Change("f");
        shown.StartRender();
        ChangeId();
        Change("g");
        shown.StartRender();
        for (int i = 0; i < 3; i++)
        {
            shown.EndRender();
            See();
        }

        Assert.Equal(["?", "?", "?", "a1", "b1", "b1", "d1=", "d1=", "d1", "e1=", "e1=", "e2", "f2", "g3="], seen);

        void Change(string next)
        {
            shown.Change(new ItemSlot<string>(own, true), $"{id}", valueChanges: true);
            own = next;
        }

        void ChangeId()
        {
            shown.Change(new ItemSlot<string>(own, true), $"{id}", valueChanges: false);
            id++;
        }

        void See() => seen.Add(!shown.TryGet(new ItemSlot<string>(own, true), $"{id}", out ItemSlot<string> slot, out string? shownId) ? "?" : slot.Value + shownId + (shown.IsOwn ? "=" : string.Empty));
    }

    // The highlight that follows the mouse renders an item too, as a press on it is on its way. C# would ask about each such press.
    [Fact(DisplayName = "port: an item awaits the page while a render with new parameters is on its way, and not while its highlight's is")]
    [Trait("Requirement", "CMB-PTR-04")]
    public void An_item_awaits_the_page_for_its_parameters()
    {
        ComboboxShownValue<string> shown = default;
        List<bool> awaits = [];
        Parameters();
        shown.StartRender();
        End();
        shown.StartRender();
        See();
        Parameters();
        See();
        shown.StartRender();
        shown.StartRender();
        See();
        for (int i = 0; i < 3; i++)
        {
            End();
        }

        Assert.Equal([false, false, false, true, true, false, false], awaits);

        void Parameters() => shown.TakeParameters();

        void End()
        {
            shown.EndRender();
            See();
        }

        void See() => awaits.Add(shown.AwaitsParameters);
    }

    private static string IdOf<T>(IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen, int index) => screen.FindAll(ItemSelector)[index].Id!;

    private static string Chosen<T>(IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen) =>
        screen.FindComponents<ComboboxRoot<T>>() is [var root] && root.Instance.Store.State.HasSelectedValue ? root.Instance.Store.SelectedValue!.ToString()! : string.Empty;

    private static Task ClickAsync<T>(IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen, int index, long detail = 1) =>
        screen.InvokeAsync(() => screen.FindAll(ItemSelector)[index].ClickAsync(new MouseEventArgs { Detail = detail }));

    private void Press(string id, int number) => test.TwinOf(ComboboxTwin.InputPart).OnItemPress($$"""{"id":"{{id}}","number":{{number}}}""");

    private void End(string? id, int number, bool changed = false) =>
        test.TwinOf(ComboboxTwin.InputPart).OnItemPressEnd($$"""{"id":{{(id is null ? "null" : $"\"{id}\"")}},"number":{{number}},"changed":{{(changed ? "true" : "false")}}}""");

    private async Task PressAndClickAsync<T>(IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen, IReadOnlyList<T> next, bool onTheWay, bool changed)
    {
        string id = IdOf(screen, 1);
        if (onTheWay)
        {
            await screen.Instance.BeforeTheAcknowledgementAsync(next, () => Press(id, 1));
        }
        else
        {
            await screen.InvokeAsync(() => Press(id, 1));
            await screen.Instance.BeforeTheAcknowledgementAsync(next, static () => { });
        }

        if (changed)
        {
            await screen.InvokeAsync(() => End(null, 1, changed: true));
        }

        await ClickAsync(screen, 1);
    }

    // A click the page sent before it had the render that gives the items `next`. An event inside a render is one bUnit never acknowledges the
    // render to, so for the items it stays on its way.
    private static async Task<Task> ClickAheadAsync<T>(IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen, int index, IReadOnlyList<T> next, long detail = 1)
    {
        AngleSharp.Dom.IElement element = screen.FindAll(ItemSelector)[index];
        Task click = Task.CompletedTask;
        await screen.Instance.BeforeTheAcknowledgementAsync(next, () => click = element.ClickAsync(new MouseEventArgs { Detail = detail }));
        return click;
    }

    // Two presses ahead of the page's answers, the first one on "Save". The page answers the second one first.
    private async Task<IRenderedComponent<BusyScreen<IReadOnlyList<string>>>> PressTwiceAsync(Template<string> template, string? first, string? second, int index)
    {
        JSRuntimeInvocationHandler<string?>[] answers = [.. new[] { 1, 2 }.Select(number => test.ComboboxHandle.Setup<string?>("showsClicked", call => call.Arguments[0] is int asked && asked == number))];
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Send", "Save"], template: template);
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        Task click = await ClickAheadAsync(screen, 1, ["Send", "Save"]);
        await screen.InvokeAsync(() => Press(IdOf(screen, index), 2));
        Task next = await ClickAheadAsync(screen, index, ["Send", "Save"], detail: 2);
        Assert.Equal((1, 1, 0), (answers[0].Invocations.Count, answers[1].Invocations.Count, clicked.Count));
        answers[1].SetResult(second);
        await screen.InvokeAsync(static () => { });
        Assert.Empty(clicked);
        answers[0].SetResult(first);
        await Task.WhenAll(click, next);
        return screen;
    }

    // A click on the second item and one on the item given, with no render on its way.
    private async Task<IRenderedComponent<BusyScreen<IReadOnlyList<string>>>> ClickTwiceAsync(Template<string> template, int second)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<string>>> screen = Screen<string>(["Send", "Save"], template: template);
        await screen.InvokeAsync(() => Press(IdOf(screen, 1), 1));
        await ClickAsync(screen, 1);
        await screen.InvokeAsync(() => Press(IdOf(screen, second), 2));
        await ClickAsync(screen, second, detail: 2);
        return screen;
    }

    // Whether the item a press's click went to still shows what it did, which the test answers for the page.
    private JSRuntimeInvocationHandler<string?> Question() => test.ComboboxHandle.Setup<string?>("showsClicked", static _ => true);

    private static Person Load(string name, bool list, int time) => new(name, list ? [$"of {name}"] : s_noTags, list ? 0 : time);

    // An open list, whose template sets no `@key` unless a test gives one.
    private IRenderedComponent<BusyScreen<IReadOnlyList<T>>> Screen<T>(IReadOnlyList<T> items, bool autocomplete = false, Func<T, T, bool>? equal = null, Template<T>? template = null)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen = test.Context.Render<BusyScreen<IReadOnlyList<T>>>(p => p
            .Add(x => x.Value, items)
            .Add(x => x.ChildContent, busy => autocomplete ? Autocomplete(busy.Value, template) : Combobox(busy.Value, equal, template)));
        Assert.Equal(items.Count, screen.FindAll(ItemSelector).Count);
        return screen;
    }

    private static RenderFragment Around(RenderFragment items, Type? part) => part is null ? items : builder =>
    {
        builder.OpenComponent(0, part);
        builder.AddComponentParameter(1, "ChildContent", items);
        builder.CloseComponent();
    };

    private RenderFragment Combobox<T>(IReadOnlyList<T> items, Func<T, T, bool>? equal, Template<T>? template) => builder =>
    {
        builder.OpenComponent<ComboboxRoot<T>>(0);
        builder.AddComponentParameter(1, nameof(ComboboxRoot<T>.DefaultOpen), true);
        builder.AddComponentParameter(2, nameof(ComboboxRoot<T>.Inline), template is not { Popup: true });
        builder.AddComponentParameter(3, nameof(ComboboxRoot<T>.IsItemEqualToValue), equal);
        builder.AddComponentParameter(4, nameof(ComboboxRoot<T>.Multiple), template?.Multiple ?? false);
        builder.AddComponentParameter(5, nameof(ComboboxRoot<T>.Grid), template?.Around == typeof(ComboboxRow));
        builder.AddComponentParameter(6, nameof(ComboboxRoot<T>.ReadOnly), template?.ReadOnly ?? false);
        if (template?.Chosen is { } chosen)
        {
            builder.AddComponentParameter(7, nameof(ComboboxRoot<T>.DefaultValue), chosen);
        }

        if (template?.Save is { } save)
        {
            builder.AddComponentParameter(8, nameof(ComboboxRoot<T>.OnValueChange), EventCallback.Factory.Create<ValueChangeEventArgs<T>>(this, save));
        }

        builder.AddComponentParameter(9, nameof(ComboboxRoot<T>.ChildContent), (RenderFragment)(root =>
        {
            root.OpenComponent<ComboboxInput>(0);
            root.CloseComponent();
            RenderFragment list = content =>
            {
                content.OpenComponent<ComboboxList<T>>(0);
                content.AddComponentParameter(1, "ChildContent", Around(Items(items, typeof(ComboboxItem<T>), template), template?.Around));
                content.CloseComponent();
            };
            root.AddContent(1, template is { Popup: true } ? Around(Around(Around(list, typeof(ComboboxPopup)), typeof(ComboboxPositioner)), typeof(ComboboxPortal)) : list);
        }));
        builder.CloseComponent();
    };

    private RenderFragment Autocomplete<T>(IReadOnlyList<T> items, Template<T>? template) => builder =>
    {
        builder.OpenComponent<AutocompleteRoot<T>>(0);
        builder.AddComponentParameter(1, nameof(AutocompleteRoot<T>.DefaultOpen), true);
        builder.AddComponentParameter(2, nameof(AutocompleteRoot<T>.Inline), true);
        builder.AddComponentParameter(3, nameof(AutocompleteRoot<T>.ChildContent), (RenderFragment)(root =>
        {
            root.OpenComponent<AutocompleteInput>(0);
            root.CloseComponent();
            root.OpenComponent<AutocompleteList<T>>(1);
            root.AddComponentParameter(2, "ChildContent", Items(items, typeof(AutocompleteItem<T>), template));
            root.CloseComponent();
        }));
        builder.CloseComponent();
    };

    private RenderFragment Items<T>(IReadOnlyList<T> items, Type part, Template<T>? template) => builder =>
    {
        for (int i = 0; i < items.Count; i++)
        {
            T item = items[i];
            builder.OpenComponent(0, part);
            builder.SetKey(template?.Key?.Invoke(item));
            if (template is not { HasValue: false })
            {
                builder.AddComponentParameter(1, "Value", item);
            }

            if (template?.Id is { } id)
            {
                builder.AddAttribute(2, "id", id(item, i));
            }

            builder.AddAttribute(3, "onclick", EventCallback.Factory.Create<MouseEventArgs>(this, () =>
            {
                clicked.Add(item!.ToString()!);
                return template?.Run?.Invoke(item) ?? Task.CompletedTask;
            }));
            if (template is { Disabled: true })
            {
                builder.AddComponentParameter(5, "Disabled", true);
            }

            builder.AddAttribute(6, "ChildContent", (RenderFragment)(content => content.AddContent(0, item!.ToString())));
            builder.CloseComponent();
        }
    };

    // What the application's template gives an item beside its content, what is around the items, and the root.
    private sealed record Template<T>(
        Func<T, object>? Key = null,
        Func<T, int, string>? Id = null,
        bool HasValue = true,
        Type? Around = null,
        bool Multiple = false,
        bool Disabled = false,
        Func<T, Task>? Run = null,
        bool ReadOnly = false,
        object? Chosen = null,
        Func<Task>? Save = null,
        bool Popup = false);

    private sealed record Person(string Name, IReadOnlyList<string> Tags, int Seen)
    {
        public override string ToString() => Name;
    }

    private readonly record struct Seat(string Name, int Price)
    {
        public override string ToString() => Name;
    }

    private sealed record City(string Name, string Country)
    {
        public override string ToString() => $"{Name} {Country}";
    }

    private sealed class Place(string name)
    {
        public string Name { get; } = name;

        public override string ToString() => Name;
    }
}
