using System.Text.Json;
using Iodine.Headless.Blazor.Interop;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// The bUnit context of the Field, Fieldset and Input tests: the library's services, a <see cref="FakeTimeProvider"/>, and
/// bUnit's JS interop mock standing in for the <c>form</c> and <c>transitions</c> modules (ADR 06 §1, twin contract tests).
/// <see cref="Module"/> is a C# stand-in for the form module's side of the conversation: it keeps each attached control's
/// value as the module would (the consumer's value, the default value while unedited), answers a refresh with a
/// <c>sync</c> report, and drives the control's reports (input, blur, keydown) into its twin with the native state a test
/// chooses. A field error's exit ends only when the transitions module reports it: <see cref="CompleteExits"/> does so.
/// </summary>
public sealed class FieldTestContext : IDisposable
{
    public const string FormModulePath = "./_content/Iodine.Headless.Blazor/js/form.js";
    public const string TransitionsModulePath = "./_content/Iodine.Headless.Blazor/js/transitions.js";

    public FieldTestContext()
    {
        Context.Services.AddIodineHeadlessBlazor();
        Context.Services.AddSingleton<TimeProvider>(Clock);
        // An interactive render, as bUnit's in-process runtime stands for WebAssembly's; Form reads it (FRM-DOM-02's marker).
        Context.UseInteractiveRendererInfo();
        Context.JSInterop.Mode = JSRuntimeMode.Loose;
        FormModule = Context.JSInterop.SetupModule(FormModulePath);
        FormHandle = FormModule.SetupModule("attach", _ => true);
        FormHandle.SetupVoid("update", _ => true).SetVoidResult();
        FormHandle.SetupVoid("dispose", _ => true).SetVoidResult();
        // A form element's read answers nothing until a title primes it with the controls' states (FormModuleStandIn.PrimeRead).
        FormRead = FormHandle.Setup<string?>("read", _ => true).SetResult(null);
        TransitionsModule = Context.JSInterop.SetupModule(TransitionsModulePath);
        TransitionsHandle = TransitionsModule.SetupModule("attach", _ => true);
        TransitionsHandle.SetupVoid("update", _ => true).SetVoidResult();
        TransitionsHandle.SetupVoid("dispose", _ => true).SetVoidResult();
        Module = new FormModuleStandIn(this);
    }

    public BunitContext Context { get; } = new();

    public FakeTimeProvider Clock { get; } = new();

    public BunitJSModuleInterop FormModule { get; }

    public BunitJSModuleInterop FormHandle { get; }

    /// <summary>The planned answer of a form element handle's <c>read</c>: every enrolled control's state as JSON.</summary>
    public JSRuntimeInvocationHandler<string?> FormRead { get; }

    public BunitJSModuleInterop TransitionsModule { get; }

    public BunitJSModuleInterop TransitionsHandle { get; }

    internal FormModuleStandIn Module { get; }

    /// <inheritdoc />
    public void Dispose() => Context.Dispose();

    /// <summary>
    /// Gives the parts Server's shape: bUnit's runtime, in-process as WebAssembly's is, behind an <see cref="IJSRuntime"/>
    /// that is not, so a form takes the paths it takes on a circuit (it refreshes a control behind C#, and a request that
    /// validated answers <c>proceed</c>). Called before the first render.
    /// </summary>
    public void UseServerRuntime() => Context.Services.AddSingleton<IJSRuntime>(new ServerShapedRuntime(Context.JSInterop.JSRuntime));

    /// <summary>The options JSON of every attach of the form module, in order.</summary>
    public IReadOnlyList<string> AttachOptions() => [.. FormModule.Invocations["attach"].Select(invocation => (string)invocation.Arguments[1]!)];

    /// <summary>The options JSON of every update sent through the form module's handles, in order.</summary>
    public IReadOnlyList<string> UpdateOptions() => [.. FormHandle.Invocations["update"].Select(invocation => (string)invocation.Arguments[0]!)];

    /// <summary>The options of every attach of the transitions module, in order.</summary>
    internal IReadOnlyList<TransitionsOptions> TransitionsAttachOptions() =>
        [.. TransitionsModule.Invocations["attach"].Select(invocation => JsonSerializer.Deserialize((string)invocation.Arguments[1]!, IodineJsonContext.Default.TransitionsOptions)!)];

    /// <summary>The options of every update sent through the transitions module's handles, in order.</summary>
    internal IReadOnlyList<TransitionsOptions> TransitionsUpdateOptions() =>
        [.. TransitionsHandle.Invocations["update"].Select(invocation => JsonSerializer.Deserialize((string)invocation.Arguments[0]!, IodineJsonContext.Default.TransitionsOptions)!)];

    /// <summary>
    /// Ends every exit in progress as the transitions module reports it, with no animation to wait for: each live twin
    /// receives the completion of the close, which a part that is open again ignores.
    /// </summary>
    public void CompleteExits<TComponent>(IRenderedComponent<TComponent> cut)
        where TComponent : IComponent
    {
        // Issue 345: the dispatches are awaited, so a caller's next read sees every completion's render (PR 157's rule: read
        // bUnit's records after the dispatcher has run the work).
        List<Task> dispatches = [];
        foreach (TransitionsTwin twin in LiveTransitionsTwins())
        {
            dispatches.Add(cut.InvokeAsync(() => twin.ReportCompletion(open: false)));
        }

        Task.WhenAll(dispatches).GetAwaiter().GetResult();
    }

    /// <summary>Reports a status change from every live transitions twin, as the module's frame step does.</summary>
    public void ReportTransitionStatus<TComponent>(IRenderedComponent<TComponent> cut, string? status)
        where TComponent : IComponent
    {
        string literal = status is null ? "null" : $"\"{status}\"";
        List<Task> dispatches = [];
        foreach (TransitionsTwin twin in LiveTransitionsTwins())
        {
            dispatches.Add(cut.InvokeAsync(() => twin.OnStatusChange($$"""{"status":{{literal}},"mounted":true}""")));
        }

        Task.WhenAll(dispatches).GetAwaiter().GetResult();
    }

    internal static FormOptions Parse(string json) => JsonSerializer.Deserialize(json, IodineJsonContext.Default.FormOptions)!;

    internal List<TransitionsTwin> LiveTransitionsTwins()
    {
        List<TransitionsTwin> twins = [];
        foreach (JSRuntimeInvocation invocation in TransitionsModule.Invocations["attach"])
        {
            try
            {
                TransitionsTwin twin = ((DotNetObjectReference<TransitionsTwin>)invocation.Arguments[2]!).Value;
                if (!twins.Contains(twin))
                {
                    twins.Add(twin);
                }
            }
            catch (ObjectDisposedException)
            {
                // The part that attached it has been disposed since.
            }
        }

        return twins;
    }
}

/// <summary>The module's side of the conversation, in C#: one entry per attached control or label, in attach order.</summary>
internal sealed class FormModuleStandIn(FieldTestContext host)
{
    private readonly List<Attached> answered = [];

    /// <summary>The attached controls, in attach order.</summary>
    public IReadOnlyList<Attached> Controls => [.. Attachments().Where(a => a.IsControl && a.Twin is not null)];

    /// <summary>The attached labels, in attach order.</summary>
    public IReadOnlyList<Attached> Labels => [.. Attachments().Where(a => !a.IsControl && !a.IsForm && a.Twin is not null)];

    /// <summary>The attached form elements, in attach order.</summary>
    public IReadOnlyList<Attached> Forms => [.. Attachments().Where(a => a.IsForm && a.Twin is not null)];

    /// <summary>The form element attached last.</summary>
    public Attached FormElement => Forms[^1];

    /// <summary>The control attached last.</summary>
    public Attached Control => Controls[^1];

    /// <summary>Answers every refresh the controls asked for, as the module does on update.</summary>
    public void Settle<TComponent>(IRenderedComponent<TComponent> cut)
        where TComponent : IComponent
    {
        foreach (Attached control in Controls)
        {
            control.Settle(cut);
        }
    }

    private IEnumerable<Attached> Attachments()
    {
        IReadOnlyList<JSRuntimeInvocation> attaches = host.FormModule.Invocations["attach"];
        for (int i = answered.Count; i < attaches.Count; i++)
        {
            JSRuntimeInvocation invocation = attaches[i];
            FormTwin? twin;
            try
            {
                twin = ((DotNetObjectReference<FormTwin>)invocation.Arguments[2]!).Value;
            }
            catch (ObjectDisposedException)
            {
                // The part that attached it has been disposed since.
                twin = null;
            }

            answered.Add(new Attached(host, twin, FieldTestContext.Parse((string)invocation.Arguments[1]!), invocation.Arguments[0]));
        }

        return answered;
    }

    /// <summary>One attached element and the state the module keeps for it.</summary>
    internal sealed class Attached
    {
        private readonly FieldTestContext host;
        private int answeredRevision;
        private bool edited;
        private FormControlOptions? options;

        public Attached(FieldTestContext host, FormTwin? twin, FormOptions attachOptions, object? target)
        {
            this.host = host;
            Twin = twin;
            Target = target;
            IsControl = attachOptions.Control is not null;
            IsForm = attachOptions.Submit is not null;
            SubmitOptions = attachOptions.Submit;
            options = attachOptions.Control;
            if (options is not null)
            {
                DomValue = options.Controlled ? options.Value ?? string.Empty : options.DefaultValue ?? string.Empty;
                answeredRevision = options.Revision;
            }
        }

        public FormTwin? Twin { get; }

        /// <summary>What the element was attached by: its <see cref="ElementReference"/> or its id.</summary>
        public object? Target { get; }

        public bool IsControl { get; }

        public bool IsForm { get; }

        /// <summary>The submit options the module last received, for a form element.</summary>
        public FormSubmitOptions? SubmitOptions { get; private set; }

        /// <summary>
        /// A native submission of the form element: the module prevents it and reports it with the submitter and the
        /// state it reads from each enrolled control; returns C#'s answer.
        /// </summary>
        public FormSubmitAnswer Submit<TComponent>(IRenderedComponent<TComponent> cut, string? submitterId = null, params FormControlState[] controls)
            where TComponent : IComponent
        {
            return StartSubmit(cut, submitterId, controls).GetAwaiter().GetResult();
        }

        /// <summary>
        /// A native submission whose answer the title awaits itself: on Server's shape a control behind C# holds it until
        /// the control's refresh ends.
        /// </summary>
        public async Task<FormSubmitAnswer> StartSubmit<TComponent>(IRenderedComponent<TComponent> cut, string? submitterId = null, params FormControlState[] controls)
            where TComponent : IComponent
        {
            string json = JsonSerializer.Serialize(SubmitRequest(submitterId, controls), IodineJsonContext.Default.FormSubmitRequest);
            string answer = await cut.InvokeAsync(() => Twin!.OnSubmitRequest(json));
            return JsonSerializer.Deserialize(answer, IodineJsonContext.Default.FormSubmitAnswer)!;
        }

        /// <summary>
        /// The module's commit of a submission whose request C# answered <c>proceed</c>, sent when no control changed since
        /// the read; returns C#'s answer. The twin's method is found by name, so the test project also builds against a base
        /// without the commit (ADR 11 §3's red check), where the title fails here.
        /// </summary>
        public FormSubmitAnswer Commit<TComponent>(IRenderedComponent<TComponent> cut, string? submitterId = null)
            where TComponent : IComponent
        {
            return StartCommit(cut, submitterId).GetAwaiter().GetResult();
        }

        /// <summary>The module's commit, whose answer the title awaits itself (a commit run as a request can wait on a refresh).</summary>
        public async Task<FormSubmitAnswer> StartCommit<TComponent>(IRenderedComponent<TComponent> cut, string? submitterId = null)
            where TComponent : IComponent
        {
            string json = JsonSerializer.Serialize(SubmitRequest(submitterId, []), IodineJsonContext.Default.FormSubmitRequest);
            System.Reflection.MethodInfo commit = typeof(FormTwin).GetMethod("OnSubmitCommit")
                ?? throw new InvalidOperationException("FormTwin has no OnSubmitCommit: the submission has one phase.");
            string answer = await cut.InvokeAsync(() => (Task<string>)commit.Invoke(Twin, [json])!);
            return JsonSerializer.Deserialize(answer, IodineJsonContext.Default.FormSubmitAnswer)!;
        }

        /// <summary>
        /// Primes the form element handle's <c>read</c> with every attached control's state as the module reads it, and
        /// has each control without an id report a <c>sync</c> to its own twin, as the module's read does.
        /// </summary>
        public void PrimeRead<TComponent>(IRenderedComponent<TComponent> cut)
            where TComponent : IComponent
        {
            // The answer's JSON is written from FormControlState, which the library has had since M2, so the test project also
            // builds against a base without the read's payload record (ADR 11 §3's red check).
            List<string> controls = [];
            foreach (Attached control in host.Module.Controls)
            {
                if (control.ElementId(cut) is { Length: > 0 } id)
                {
                    FormControlState state = new() { Id = id, Value = control.DomValue, Validity = control.Native };
                    controls.Add(JsonSerializer.Serialize(state, IodineJsonContext.Default.FormControlState));
                }
                else
                {
                    control.Sync(cut);
                }
            }

            host.FormRead.SetResult("{\"controls\":[" + string.Join(",", controls) + "]}");
        }

        /// <summary>
        /// A native submission that reads every attached control as the module would: its id, the value it keeps and its
        /// native state.
        /// </summary>
        public FormSubmitAnswer SubmitAll<TComponent>(IRenderedComponent<TComponent> cut, string? submitterId = null)
            where TComponent : IComponent
        {
            List<FormControlState> controls = [];
            foreach (Attached control in host.Module.Controls)
            {
                if (control.ElementId(cut) is { } id)
                {
                    controls.Add(new FormControlState { Id = id, Value = control.DomValue, Validity = control.Native });
                }
            }

            return Submit(cut, submitterId, [.. controls]);
        }

        /// <summary>The DOM id of the attached element, or <see langword="null"/> once it is no longer rendered.</summary>
        public string? ElementId<TComponent>(IRenderedComponent<TComponent> cut)
            where TComponent : IComponent
        {
            return Target switch
            {
                string id => cut.FindAll($"[id='{id}']").Count > 0 ? id : null,
                ElementReference element => cut.FindAll($"[blazor\\:elementreference='{element.Id}']") is { Count: > 0 } found ? found[0].GetAttribute("id") : null,
                _ => null,
            };
        }

        /// <summary>The submit options of every update the form element received, in order.</summary>
        public IReadOnlyList<FormSubmitOptions> SubmitUpdates() =>
            [.. host.UpdateOptions().Select(FieldTestContext.Parse).Where(o => o.Submit is not null).Select(o => o.Submit!)];

        /// <summary>The element's value as the module keeps it.</summary>
        public string DomValue { get; set; } = string.Empty;

        /// <summary>The native state the module reports; tests set it before an event.</summary>
        public NativeValidity Native { get; set; } = NativeValidity.Default;

        /// <summary>The control options the module last received.</summary>
        public FormControlOptions? Options => options;

        /// <summary>Types a value: the module's input report.</summary>
        public void Input<TComponent>(IRenderedComponent<TComponent> cut, string value, NativeValidity? native = null, bool defaultPrevented = false)
            where TComponent : IComponent
        {
            DomValue = value;
            edited = true;
            Native = native ?? Native;
            Report(cut, "input", new EventSnapshot { Kind = EventKind.InputEvent, Type = "input", DefaultPrevented = defaultPrevented, Target = new EventTargetInfo { TagName = "INPUT" } });
            Settle(cut);
        }

        /// <summary>The module's report of a focus, which carries no value and is sent only when the options ask for it.</summary>
        public void Focus<TComponent>(IRenderedComponent<TComponent> cut)
            where TComponent : IComponent
        {
            Assert.True(Options!.ReportFocus);
            FormControlReport report = new() { Type = "focus", Event = new EventSnapshot { Kind = EventKind.FocusEvent, Type = "focus", Target = new EventTargetInfo { TagName = "INPUT" } } };
            string json = JsonSerializer.Serialize(report, IodineJsonContext.Default.FormControlReport);
            cut.InvokeAsync(() => Twin!.OnControlReport(json));
        }

        /// <summary>The module's blur report.</summary>
        public void Blur<TComponent>(IRenderedComponent<TComponent> cut, NativeValidity? native = null)
            where TComponent : IComponent
        {
            Native = native ?? Native;
            Report(cut, "blur", new EventSnapshot { Kind = EventKind.FocusEvent, Type = "blur", Target = new EventTargetInfo { TagName = "INPUT" } });
            Settle(cut);
        }

        /// <summary>The module's keydown report, and for Enter in an input of the enclosing form, its deferred enter report.</summary>
        public void KeyDown<TComponent>(IRenderedComponent<TComponent> cut, string key, bool sameForm = false, bool defaultPrevented = false, string tagName = "INPUT")
            where TComponent : IComponent
        {
            EventSnapshot snapshot = new() { Kind = EventKind.KeyboardEvent, Type = "keydown", Key = key, Code = key, DefaultPrevented = defaultPrevented, Target = new EventTargetInfo { TagName = tagName } };
            Report(cut, "keydown", snapshot, sameForm);
            Settle(cut);
        }

        /// <summary>The module's deferred enter report.</summary>
        public void Enter<TComponent>(IRenderedComponent<TComponent> cut, bool sameForm = true)
            where TComponent : IComponent
        {
            Report(cut, "enter", null, sameForm);
            Settle(cut);
        }

        /// <summary>The module's <c>sync</c> report with the element's current state, as a form element's read asks for.</summary>
        public void Sync<TComponent>(IRenderedComponent<TComponent> cut)
            where TComponent : IComponent
        {
            Report(cut, "sync", null);
        }

        /// <summary>The module's report that the element already had focus when it was attached or enabled.</summary>
        public void Focused<TComponent>(IRenderedComponent<TComponent> cut)
            where TComponent : IComponent
        {
            Report(cut, "focus", null);
        }

        /// <summary>Applies the options the control sent and answers a refresh.</summary>
        public void Settle<TComponent>(IRenderedComponent<TComponent> cut)
            where TComponent : IComponent
        {
            if (!IsControl)
            {
                return;
            }

            IReadOnlyList<string> updates = host.UpdateOptions();
            FormControlOptions? latest = null;
            foreach (string json in updates)
            {
                FormControlOptions? control = FieldTestContext.Parse(json).Control;
                if (control is not null)
                {
                    latest = control;
                }
            }

            if (latest is null || ReferenceEquals(latest, options))
            {
                return;
            }

            FormControlOptions? previous = options;
            options = latest;
            if (latest.Controlled && latest.Value is not null)
            {
                DomValue = latest.Value;
            }
            else if (!latest.Controlled && previous?.DefaultValue != latest.DefaultValue && !edited)
            {
                DomValue = latest.DefaultValue ?? string.Empty;
            }

            if (latest.Revision > answeredRevision)
            {
                answeredRevision = latest.Revision;
                Report(cut, "sync", null);
            }
        }

        private static FormSubmitRequest SubmitRequest(string? submitterId, FormControlState[] controls) => new()
        {
            Event = new EventSnapshot { Kind = EventKind.Event, Type = "submit", DefaultPrevented = true, Target = new EventTargetInfo { TagName = "FORM" } },
            SubmitterId = submitterId,
            Controls = controls,
        };

        private void Report<TComponent>(IRenderedComponent<TComponent> cut, string type, EventSnapshot? snapshot, bool sameForm = false)
            where TComponent : IComponent
        {
            FormControlReport report = new()
            {
                Type = type,
                Value = DomValue,
                Validity = Native with { OwnMessageInstalled = options?.CustomValidity is not null },
                Event = snapshot,
                SameForm = sameForm,
                Revision = answeredRevision,
            };
            string json = JsonSerializer.Serialize(report, IodineJsonContext.Default.FormControlReport);
            cut.InvokeAsync(() => Twin!.OnControlReport(json));
        }
    }
}

// A test double, not interop: the analyzer reads its members as JS interop calls.
#pragma warning disable BL0016

/// <summary>Server's shape for a title: bUnit's runtime, which is in-process as WebAssembly's is, behind one that is not.</summary>
/// <param name="inner">bUnit's runtime.</param>
internal sealed class ServerShapedRuntime(IJSRuntime inner) : IJSRuntime
{
    public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) => inner.InvokeAsync<TValue>(identifier, args);

    public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) =>
        inner.InvokeAsync<TValue>(identifier, cancellationToken, args);
}
