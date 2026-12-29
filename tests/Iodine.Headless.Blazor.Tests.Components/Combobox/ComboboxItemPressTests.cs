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

    [Fact(DisplayName = "port: the value the page shows in an item follows the renders it has acknowledged, one by one")]
    [Trait("Requirement", "CMB-PTR-04")]
    public void The_value_the_page_shows_follows_the_acknowledged_renders()
    {
        ComboboxShownValue<string> shown = default;
        string own = "a";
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

        Assert.Equal(["?", "?", "?", "a", "b", "b", "d=", "d=", "d", "e="], seen);

        void Change(string next)
        {
            shown.Change(new ItemSlot<string>(own, true));
            own = next;
        }

        void See() => seen.Add(!shown.TryGet(new ItemSlot<string>(own, true), out ItemSlot<string> slot) ? "?" : slot.Value + (shown.IsOwn ? "=" : string.Empty));
    }

    private static string IdOf<T>(IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen, int index) => screen.FindAll("[role=option]")[index].Id!;

    private static string Chosen<T>(IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen) =>
        screen.FindComponents<ComboboxRoot<T>>() is [var root] && root.Instance.Store.State.HasSelectedValue ? root.Instance.Store.SelectedValue!.ToString()! : string.Empty;

    private static Task ClickAsync<T>(IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen, int index, long detail = 1) =>
        screen.InvokeAsync(() => screen.FindAll("[role=option]")[index].ClickAsync(new MouseEventArgs { Detail = detail }));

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

    // An open list whose template sets no `@key`.
    private IRenderedComponent<BusyScreen<IReadOnlyList<T>>> Screen<T>(IReadOnlyList<T> items, bool autocomplete = false, Func<T, T, bool>? equal = null)
    {
        IRenderedComponent<BusyScreen<IReadOnlyList<T>>> screen = test.Context.Render<BusyScreen<IReadOnlyList<T>>>(p => p
            .Add(x => x.Value, items)
            .Add(x => x.ChildContent, busy => autocomplete ? Autocomplete(busy.Value) : Combobox(busy.Value, equal)));
        Assert.Equal(items.Count, screen.FindAll("[role=option]").Count);
        return screen;
    }

    private RenderFragment Combobox<T>(IReadOnlyList<T> items, Func<T, T, bool>? equal) => builder =>
    {
        builder.OpenComponent<ComboboxRoot<T>>(0);
        builder.AddComponentParameter(1, nameof(ComboboxRoot<T>.DefaultOpen), true);
        builder.AddComponentParameter(2, nameof(ComboboxRoot<T>.Inline), true);
        builder.AddComponentParameter(3, nameof(ComboboxRoot<T>.IsItemEqualToValue), equal);
        builder.AddComponentParameter(4, nameof(ComboboxRoot<T>.ChildContent), (RenderFragment)(root =>
        {
            root.OpenComponent<ComboboxInput>(0);
            root.CloseComponent();
            root.OpenComponent<ComboboxList<T>>(1);
            root.AddComponentParameter(2, "ChildContent", Items(items, typeof(ComboboxItem<T>)));
            root.CloseComponent();
        }));
        builder.CloseComponent();
    };

    private RenderFragment Autocomplete<T>(IReadOnlyList<T> items) => builder =>
    {
        builder.OpenComponent<AutocompleteRoot<T>>(0);
        builder.AddComponentParameter(1, nameof(AutocompleteRoot<T>.DefaultOpen), true);
        builder.AddComponentParameter(2, nameof(AutocompleteRoot<T>.Inline), true);
        builder.AddComponentParameter(3, nameof(AutocompleteRoot<T>.ChildContent), (RenderFragment)(root =>
        {
            root.OpenComponent<AutocompleteInput>(0);
            root.CloseComponent();
            root.OpenComponent<AutocompleteList<T>>(1);
            root.AddComponentParameter(2, "ChildContent", Items(items, typeof(AutocompleteItem<T>)));
            root.CloseComponent();
        }));
        builder.CloseComponent();
    };

    private RenderFragment Items<T>(IReadOnlyList<T> items, Type part) => builder =>
    {
        foreach (T item in items)
        {
            builder.OpenComponent(0, part);
            builder.AddComponentParameter(1, "Value", item);
            builder.AddAttribute(2, "onclick", EventCallback.Factory.Create<MouseEventArgs>(this, () => clicked.Add(item!.ToString()!)));
            builder.AddAttribute(3, "ChildContent", (RenderFragment)(content => content.AddContent(0, item!.ToString())));
            builder.CloseComponent();
        }
    };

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
