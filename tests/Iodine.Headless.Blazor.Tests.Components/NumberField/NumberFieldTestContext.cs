using System.Text.Json;
using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// The bUnit context of the NumberField tests: the library's services, a captured logger, and bUnit's JS interop mock
/// standing in for the <c>button</c> module on each stepper. A test drives the steppers' twins as the module would (ADR 06
/// §1): <see cref="ClickAsync"/> is the single-action click report (a keyboard click or a tap, which Base UI's
/// <c>fireEvent.click</c> is), <see cref="PressAsync"/> a mouse press's start and first tick, <see cref="TickAsync"/> a
/// repeated tick and <see cref="ReleaseAsync"/> the release.
/// </summary>
public sealed class NumberFieldTestContext : IDisposable
{
    public const string ButtonModulePath = "./_content/Iodine.Headless.Blazor/js/button.js";
    public const string FormModulePath = "./_content/Iodine.Headless.Blazor/js/form.js";
    public const string NumberFieldModulePath = "./_content/Iodine.Headless.Blazor/js/number-field.js";

    public const string InteractionsModulePath = "./_content/Iodine.Headless.Blazor/js/interactions.js";

    /// <summary>Initializes a new instance of the <see cref="NumberFieldTestContext"/> class.</summary>
    /// <param name="ios">Whether the stubbed <c>readPlatformFlags</c> reports iOS (NUM-STA-19).</param>
    public NumberFieldTestContext(bool ios = false)
    {
        Context.JSInterop.SetupModule(InteractionsModulePath)
            .Setup<string>("readPlatformFlags")
            .SetResult(ios ? """{"voiceOver":false,"mac":false,"ios":true}""" : """{"voiceOver":false,"mac":false,"ios":false}""");
        Context.Services.AddIodineHeadlessBlazor();
        Context.Services.AddSingleton<ILogger<NumberFieldRoot>>(Logger);
        ButtonModule = Context.JSInterop.SetupModule(ButtonModulePath);
        ButtonHandle = ButtonModule.SetupModule("attach", _ => true);
        ButtonHandle.SetupVoid("update", _ => true).SetVoidResult();
        ButtonHandle.SetupVoid("dispose", _ => true).SetVoidResult();
        FormModule = Context.JSInterop.SetupModule(FormModulePath);
        FormHandle = FormModule.SetupModule("attach", _ => true);
        FormHandle.SetupVoid("update", _ => true).SetVoidResult();
        FormHandle.SetupVoid("dispose", _ => true).SetVoidResult();
        NumberFieldModule = Context.JSInterop.SetupModule(NumberFieldModulePath);
        NumberFieldHandle = NumberFieldModule.SetupModule("attach", _ => true);
        NumberFieldHandle.SetupVoid("update", _ => true).SetVoidResult();
        NumberFieldHandle.SetupVoid("dispose", _ => true).SetVoidResult();
    }

    public BunitContext Context { get; } = new();

    public CapturingLogger<NumberFieldRoot> Logger { get; } = new();

    public BunitJSModuleInterop ButtonModule { get; }

    public BunitJSModuleInterop ButtonHandle { get; }

    public BunitJSModuleInterop FormModule { get; }

    public BunitJSModuleInterop FormHandle { get; }

    public BunitJSModuleInterop NumberFieldModule { get; }

    public BunitJSModuleInterop NumberFieldHandle { get; }

    /// <summary>The options JSON of every <c>number-field</c> attach and update of the visible input, in order.</summary>
    public IReadOnlyList<string> NumberFieldOptions =>
        [
            .. NumberFieldModule.Invocations["attach"].Select(i => (string)i.Arguments[1]!).Where(IsInputOptions),
            .. NumberFieldHandle.Invocations["update"].Select(i => (string)i.Arguments[0]!).Where(IsInputOptions),
        ];

    /// <summary>The options JSON of every <c>number-field</c> attach and update of a scrub area or a cursor, in order.</summary>
    public IReadOnlyList<string> ScrubOptions =>
        [
            .. NumberFieldModule.Invocations["attach"].Select(i => (string)i.Arguments[1]!).Where(o => !IsInputOptions(o)),
            .. NumberFieldHandle.Invocations["update"].Select(i => (string)i.Arguments[0]!).Where(o => !IsInputOptions(o)),
        ];

    /// <summary>The options JSON of every <c>button</c> update, in order.</summary>
    public IReadOnlyList<string> ButtonUpdates => [.. ButtonHandle.Invocations["update"].Select(i => (string)i.Arguments[0]!)];

    /// <summary>The control options of every <c>form</c> attach and update, in order.</summary>
    internal IReadOnlyList<FormControlOptions> FormOptions =>
        [
            .. FormModule.Invocations["attach"].Select(i => JsonSerializer.Deserialize((string)i.Arguments[1]!, IodineJsonContext.Default.FormOptions)!.Control!),
            .. FormHandle.Invocations["update"].Select(i => JsonSerializer.Deserialize((string)i.Arguments[0]!, IodineJsonContext.Default.FormOptions)!.Control!),
        ];

    /// <inheritdoc />
    public void Dispose() => Context.Dispose();

    /// <summary>The snapshot JSON of a pointer or mouse event, as the module takes it.</summary>
    public static string EventJson(string type, string pointerType = "mouse", int detail = 1, bool shiftKey = false, bool altKey = false)
    {
        return $$"""
            {"kind":"PointerEvent","type":"{{type}}","key":null,"code":null,"altKey":{{Bool(altKey)}},"ctrlKey":false,
             "metaKey":false,"shiftKey":{{Bool(shiftKey)}},"pointerType":"{{pointerType}}","detail":{{detail}},"buttons":1,
             "target":{"id":null,"tagName":"BUTTON"},"defaultPrevented":false,"timeStamp":7}
            """;
    }

    /// <summary>The <see cref="ButtonTwin"/> attached to <paramref name="stepper"/>'s element.</summary>
    internal ButtonTwin ButtonTwin(IComponent stepper)
    {
        ElementReference? element = stepper switch
        {
            NumberFieldIncrement increment => increment.Element,
            NumberFieldDecrement decrement => decrement.Element,
            _ => throw new ArgumentException("Not a stepper.", nameof(stepper)),
        };
        JSRuntimeInvocation attach = ButtonModule.Invocations["attach"].Last(i => Equals(i.Arguments[0], element));
        return ((DotNetObjectReference<ButtonTwin>)attach.Arguments[2]!).Value;
    }

    /// <summary>Reports a single-action click, as the module does for a keyboard click or a tap.</summary>
    internal Task ClickAsync<TComponent>(IRenderedComponent<TComponent> cut, IComponent stepper, bool shiftKey = false, bool altKey = false)
        where TComponent : IComponent
    {
        ButtonTwin twin = ButtonTwin(stepper);
        string json = $$"""{"event":{{EventJson("click", "", 0, shiftKey, altKey)}}}""";
        return cut.InvokeAsync(() => twin.OnHoldClick(json));
    }

    /// <summary>Reports a mouse press: the start of a sequence and its first tick.</summary>
    internal Task PressAsync<TComponent>(IRenderedComponent<TComponent> cut, IComponent stepper, string pointerType = "mouse", bool shiftKey = false, bool altKey = false)
        where TComponent : IComponent
    {
        ButtonTwin twin = ButtonTwin(stepper);
        string json = $$"""{"event":{{EventJson("pointerdown", pointerType, 1, shiftKey, altKey)}},"start":true}""";
        return cut.InvokeAsync(() => twin.OnHoldTick(json));
    }

    /// <summary>Reports a repeated tick of the running sequence.</summary>
    internal Task TickAsync<TComponent>(IRenderedComponent<TComponent> cut, IComponent stepper, string pointerType = "mouse")
        where TComponent : IComponent
    {
        ButtonTwin twin = ButtonTwin(stepper);
        string json = $$"""{"event":{{EventJson("pointerdown", pointerType)}}}""";
        return cut.InvokeAsync(() => twin.OnHoldTick(json));
    }

    /// <summary>Reports the release of a sequence.</summary>
    internal Task ReleaseAsync<TComponent>(IRenderedComponent<TComponent> cut, IComponent stepper)
        where TComponent : IComponent
    {
        ButtonTwin twin = ButtonTwin(stepper);
        string json = $$"""{"event":{{EventJson("pointerup")}}}""";
        return cut.InvokeAsync(() => twin.OnHoldStop(json));
    }

    // The module owns the visible input's `value` from attach (C# → JS): the text the user sees is the last text C# sent.
    /// <summary>Gets the text the visible input shows: the last text sent to the <c>number-field</c> module.</summary>
    public string Text => JsonDocument.Parse(NumberFieldOptions[^1]).RootElement.GetProperty("value").GetString()!;

    /// <summary>Gets the revision the last options answer.</summary>
    public int SentRevision => JsonDocument.Parse(NumberFieldOptions[^1]).RootElement.GetProperty("revision").GetInt32();

    /// <summary>Gets the version of the text sent last.</summary>
    public int SentVersion => NumberFieldOptions
        .Select(options => JsonDocument.Parse(options).RootElement.TryGetProperty("version", out JsonElement version) ? version.GetInt32() : 0)
        .Last(version => version != 0);

    /// <summary>Gets the selection the module gives the input with the last options: the one named, or the end of the text.</summary>
    public (int Start, int End) Caret =>
        JsonDocument.Parse(NumberFieldOptions[^1]).RootElement.TryGetProperty("caret", out JsonElement caret)
            ? (caret[0].GetInt32(), caret[1].GetInt32())
            : (Text.Length, Text.Length);

    /// <summary>The <see cref="NumberFieldTwin"/> attached last.</summary>
    internal NumberFieldTwin NumberFieldTwin() =>
        NumberFieldModule.Invocations["attach"].Select(i => i.Arguments[2]).OfType<DotNetObjectReference<NumberFieldTwin>>().Last().Value;

    /// <summary>The <see cref="NumberFieldScrubTwin"/> of the scrub area attached <paramref name="index"/>-th (0 for the first).</summary>
    internal NumberFieldScrubTwin ScrubTwin(int index = 0) =>
        NumberFieldModule.Invocations["attach"]
            .Where(i => ((string)i.Arguments[1]!).Contains(ScrubPart, StringComparison.Ordinal))
            .Select(i => ((DotNetObjectReference<NumberFieldScrubTwin>)i.Arguments[2]!).Value)
            .ElementAt(index);

    /// <summary>Reports the start of a scrub, as the module does after a primary pointerdown.</summary>
    internal Task ScrubStartAsync<TComponent>(IRenderedComponent<TComponent> cut, bool cursor = true, int area = 0)
        where TComponent : IComponent
    {
        NumberFieldScrubTwin twin = ScrubTwin(area);
        string json = JsonSerializer.Serialize(new { cursor, @event = new { kind = "PointerEvent", type = "pointerdown", pointerType = "mouse" } });
        return cut.InvokeAsync(() => twin.OnScrubStart(json));
    }

    /// <summary>Reports the outcome of the pointer-lock request.</summary>
    internal Task ScrubLockAsync<TComponent>(IRenderedComponent<TComponent> cut, bool denied, int area = 0)
        where TComponent : IComponent
    {
        NumberFieldScrubTwin twin = ScrubTwin(area);
        string json = JsonSerializer.Serialize(new { denied });
        return cut.InvokeAsync(() => twin.OnScrubLock(json));
    }

    /// <summary>Reports a scrub step with the move's delta on the scrub axis and the input's next revision.</summary>
    internal Task ScrubStepAsync<TComponent>(IRenderedComponent<TComponent> cut, double delta, bool shiftKey = false, bool altKey = false, int area = 0)
        where TComponent : IComponent
    {
        NumberFieldScrubTwin twin = ScrubTwin(area);
        string json = JsonSerializer.Serialize(new { delta, revision = ++inputRevision, @event = new { kind = "PointerEvent", type = "pointermove", pointerType = "mouse", shiftKey, altKey } });
        return cut.InvokeAsync(() => twin.OnScrubStep(json));
    }

    /// <summary>Reports the release that ends a scrub.</summary>
    internal Task ScrubEndAsync<TComponent>(IRenderedComponent<TComponent> cut, int area = 0)
        where TComponent : IComponent
    {
        NumberFieldScrubTwin twin = ScrubTwin(area);
        string json = JsonSerializer.Serialize(new { @event = new { kind = "PointerEvent", type = "pointerup" } });
        return cut.InvokeAsync(() => twin.OnScrubEnd(json));
    }

    private const string ScrubPart = "\"part\":\"scrub\"";

    private static bool IsInputOptions(string json) => !json.Contains("\"part\":", StringComparison.Ordinal);

    /// <summary>Reports a focus of the visible input, as the module does.</summary>
    internal Task FocusAsync<TComponent>(IRenderedComponent<TComponent> cut)
        where TComponent : IComponent
    {
        NumberFieldTwin twin = NumberFieldTwin();
        return cut.InvokeAsync(() => twin.OnInputFocus("""{"event":{"kind":"FocusEvent","type":"focus"}}"""));
    }

    /// <summary>Reports a blur of the visible input with the text it shows and the next revision, as the module does.</summary>
    internal Task BlurAsync<TComponent>(IRenderedComponent<TComponent> cut, string text, bool again = false, int? revision = null, int after = 0, int behind = 0)
        where TComponent : IComponent
    {
        NumberFieldTwin twin = NumberFieldTwin();
        string json = JsonSerializer.Serialize(new { text, revision = revision ?? ++inputRevision, after, behind, @event = new { kind = "FocusEvent", type = "blur" }, again });
        return ReportAsync(() => cut.InvokeAsync(() => twin.OnInputBlur(json)));
    }

    private int inputRevision;

    /// <summary>Starts the revisions anew, as the module attached to a new input does.</summary>
    internal void RestartRevisions() => inputRevision = 0;

    /// <summary>Reports an allowed edit of the visible input, as the module does, with the next revision.</summary>
    internal Task ChangeAsync<TComponent>(IRenderedComponent<TComponent> cut, string text)
        where TComponent : IComponent
    {
        NumberFieldTwin twin = NumberFieldTwin();
        string json = JsonSerializer.Serialize(new { text, revision = ++inputRevision, @event = new { kind = "InputEvent", type = "input" } });
        return cut.InvokeAsync(() => twin.OnInputChange(json));
    }

    /// <summary>Reports what a key did in a text C# may have changed since, with the next revision.</summary>
    /// <param name="cut">The rendered component.</param>
    /// <param name="edit">The edit, as the module writes it.</param>
    /// <param name="text">The text the input shows after it, which only an edit of the field's own text uses.</param>
    /// <param name="seen">The version of the text the input showed, or <see langword="null"/> for the one sent last.</param>
    /// <param name="paste">Whether the edit is a paste.</param>
    internal Task EditAsync<TComponent>(IRenderedComponent<TComponent> cut, object? edit, string text = "unused", int? seen = 0, bool paste = false)
        where TComponent : IComponent
    {
        NumberFieldTwin twin = NumberFieldTwin();
        string json = JsonSerializer.Serialize(new
        {
            text,
            edit,
            seen = seen ?? SentVersion,
            revision = ++inputRevision,
            @event = new { kind = paste ? "ClipboardEvent" : "InputEvent", type = paste ? "paste" : "input" },
        });
        return ReportAsync(() => cut.InvokeAsync(() =>
        {
            if (paste)
            {
                twin.OnInputPaste(json);
            }
            else
            {
                twin.OnInputChange(json);
            }
        }));
    }

    private Func<Task> lastReport = static () => Task.CompletedTask;

    private Task ReportAsync(Func<Task> report) => (lastReport = report)();

    /// <summary>Reports the last edit, step key or blur once more, as the module does when the connection lost it or its answer.</summary>
    internal Task ReportAgainAsync() => lastReport();

    /// <summary>Reports a step key the module prevented, with the text the input showed and the next revision, or the one given.</summary>
    internal Task KeyAsync<TComponent>(IRenderedComponent<TComponent> cut, string key, bool altKey = false, bool shiftKey = false, string? text = null, bool again = false, int? revision = null, int after = 0, int behind = 0)
        where TComponent : IComponent
    {
        NumberFieldTwin twin = NumberFieldTwin();
        string json = JsonSerializer.Serialize(new { key, text = text ?? Text, revision = revision ?? ++inputRevision, after, behind, @event = new { kind = "KeyboardEvent", type = "keydown", key, altKey, shiftKey }, again });
        return ReportAsync(() => cut.InvokeAsync(() => twin.OnKeyStep(json)));
    }

    /// <summary>Asks behind a report of a stepper with the next revision, as the module does on Server.</summary>
    internal Task AskBehindStepperAsync<TComponent>(IRenderedComponent<TComponent> cut)
        where TComponent : IComponent
    {
        NumberFieldTwin twin = NumberFieldTwin();
        string json = JsonSerializer.Serialize(new { revision = ++inputRevision });
        return cut.InvokeAsync(() => twin.OnStepperPress(json));
    }

    /// <summary>Reports a paste the module prevented, with the spliced text and the next revision.</summary>
    internal Task PasteAsync<TComponent>(IRenderedComponent<TComponent> cut, string splicedText)
        where TComponent : IComponent
    {
        NumberFieldTwin twin = NumberFieldTwin();
        string json = JsonSerializer.Serialize(new { text = splicedText, revision = ++inputRevision, @event = new { kind = "ClipboardEvent", type = "paste" } });
        return cut.InvokeAsync(() => twin.OnInputPaste(json));
    }

    /// <summary>Reports a wheel step of the focused input with the next revision, as the module does.</summary>
    internal Task WheelAsync<TComponent>(IRenderedComponent<TComponent> cut, int direction, bool shiftKey = false, bool altKey = false)
        where TComponent : IComponent
    {
        NumberFieldTwin twin = NumberFieldTwin();
        string json = JsonSerializer.Serialize(new { direction, revision = ++inputRevision, @event = new { kind = "WheelEvent", type = "wheel", shiftKey, altKey } });
        return cut.InvokeAsync(() => twin.OnWheelStep(json));
    }

    /// <summary>Reports a browser autofill of the hidden input.</summary>
    internal Task AutofillAsync<TComponent>(IRenderedComponent<TComponent> cut, double? value)
        where TComponent : IComponent
    {
        NumberFieldTwin twin = NumberFieldTwin();
        string json = JsonSerializer.Serialize(new { value, @event = new { kind = "Event", type = "change" } });
        return cut.InvokeAsync(() => twin.OnAutofill(json));
    }

    private static string Bool(bool value) => value ? "true" : "false";
}
