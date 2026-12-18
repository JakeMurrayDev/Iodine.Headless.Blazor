using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

// Family tests use the project's root namespace.
namespace Iodine.Headless.Blazor.Tests.Components;

// CMB-STA-20 (AriaCombobox.tsx:1291-1308): the sync of the input to the selected label belongs to the commit that moved the
// selection, so it has run before the next event. Every title moves the selection of a root nothing renders afterwards (the
// callbacks' receiver is the test class), then types: the typed text has to stay.
/// <summary>Combobox at L2: the text typed after each way of moving a single selection.</summary>
public sealed class ComboboxTypedAfterSelectionTests : IDisposable
{
    private static readonly string[] s_fruits = ["apple", "banana", "cherry"];

    private readonly ComboboxTestContext test = new();

    private readonly List<(string Text, EventReason Reason)> inputChanges = [];

    private Action<ValueChangeEventArgs<string>>? onInput;

    private Action<ValueChangeEventArgs<string>>? onValue;

    private bool vetoClose;

    /// <inheritdoc />
    public void Dispose() => test.Dispose();

    [Theory(DisplayName = "port: the first text typed after Escape cleared the value stays")]
    [Trait("Requirement", "CMB-STA-20")]
    [Trait("Requirement", "CMB-KEY-05")]
    [InlineData(false)]
    [InlineData(true)]
    public async Task The_first_text_typed_after_escape_cleared_the_value_stays(bool decided)
    {
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["DefaultValue"] = "apple" });
        Assert.Equal("apple", Text(cut));

        await EscapeAsync(cut, decided);
        Assert.Equal(string.Empty, Text(cut));
        Assert.Null(cut.Instance.Root!.Store.SelectedValue);

        await test.TypeAsync(cut, "a");
        Assert.Equal("a", Text(cut));
        Assert.Equal(("a", EventReason.InputChange), inputChanges[^1]);
    }

    // ComboboxInput.tsx:347-362: the text and the value share one details object, so a canceled text keeps both and a canceled
    // value keeps only the value. Neither moves the selection, so neither leaves a sync behind.
    [Theory(DisplayName = "port: the first text typed after a canceled Escape stays")]
    [Trait("Requirement", "CMB-STA-20")]
    [Trait("Requirement", "CMB-KEY-05")]
    [Trait("Coverage", "a11y-review-1")]
    [InlineData(true, "apple")]
    [InlineData(false, "")]
    public async Task The_first_text_typed_after_a_canceled_escape_stays(bool cancelsText, string left)
    {
        Action<ValueChangeEventArgs<string>> cancel = args =>
        {
            if (args.Details.Reason == EventReason.EscapeKey)
            {
                args.Details.Cancel();
            }
        };
        (onInput, onValue) = cancelsText ? (cancel, onValue) : (onInput, cancel);
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["DefaultValue"] = "apple" });

        await EscapeAsync(cut, decided: false);
        Assert.Equal(left, Text(cut));
        Assert.Equal("apple", cut.Instance.Root!.Store.SelectedValue);

        await test.TypeAsync(cut, left + "x");
        Assert.Equal(left + "x", Text(cut));
    }

    [Fact(DisplayName = "port: the first text typed after the browser filled the value stays")]
    [Trait("Requirement", "CMB-STA-20")]
    [Trait("Requirement", "CMB-EVT-11")]
    public async Task The_first_text_typed_after_an_autofill_stays()
    {
        IRenderedComponent<ComboboxHarness> cut = Render([]);
        JSRuntimeInvocation attach = test.Snap(test.Form, "attach").Last(invocation => invocation.Arguments[1] is string json && json.Contains("\"reportAutofill\":true", StringComparison.Ordinal));
        FormTwin twin = ((DotNetObjectReference<FormTwin>)attach.Arguments[2]!).Value;
        await cut.InvokeAsync(() => twin.OnAutofill($$"""{"text":"banana","defaultPrevented":false,"event":{{ComboboxTestContext.InputEvent}}}"""));
        Assert.Equal("banana", Text(cut));

        await test.TypeAsync(cut, "banan");
        Assert.Equal("banan", Text(cut));
    }

    [Fact(DisplayName = "port: the first text typed after an item press whose close is canceled stays")]
    [Trait("Requirement", "CMB-STA-20")]
    [Trait("Requirement", "CMB-PTR-04")]
    public async Task The_first_text_typed_after_an_item_press_whose_close_is_canceled_stays()
    {
        vetoClose = true;
        IRenderedComponent<ComboboxHarness> cut = Render(new() { ["DefaultOpen"] = true });
        await cut.InvokeAsync(() => cut.Find("[data-testid=item-banana]").Click());
        Assert.Equal("banana", Text(cut));

        await test.TypeAsync(cut, "banan");
        Assert.Equal("banan", Text(cut));
    }

    private static string Text(IRenderedComponent<ComboboxHarness> cut) => cut.Instance.Root!.Store.State.InputValue;

    // The closed Escape as WebAssembly decides it inside the keydown, and as Server's module reports it.
    private Task EscapeAsync(IRenderedComponent<ComboboxHarness> cut, bool decided)
    {
        ComboboxTwin twin = test.TwinOf(ComboboxTwin.InputPart);
        return decided
            ? cut.InvokeAsync(() => { _ = twin.Decide(ComboboxTwin.ClearPoint, ComboboxTestContext.Key("Escape")); })
            : cut.InvokeAsync(() => twin.OnClear($$"""{"index":-1,"event":{{ComboboxTestContext.Key("Escape")}}}"""));
    }

    private IRenderedComponent<ComboboxHarness> Render(Dictionary<string, object?> root)
    {
        root["Items"] = (IReadOnlyList<string>)s_fruits;
        root["OnValueChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<string>>(this, args => onValue?.Invoke(args));
        root["OnInputValueChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<string>>(this, args =>
        {
            inputChanges.Add((args.Value, args.Details.Reason));
            onInput?.Invoke(args);
        });
        root["OnOpenChange"] = EventCallback.Factory.Create<ValueChangeEventArgs<bool>>(this, args =>
        {
            if (vetoClose && !args.Value)
            {
                args.Details.Cancel();
            }
        });
        return test.Context.Render<ComboboxHarness>(p => p.Add(x => x.RootParameters, root));
    }
}
