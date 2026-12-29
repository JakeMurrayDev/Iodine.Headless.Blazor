using System.Collections;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.Logging;

namespace Iodine.Headless.Blazor;

// ADR 05 Amendments 2026-10-18, item 1; EVD-STA-05; EVD-ALG-08, EVD-STA-01..06, UTL-STA-01..06; ADR 05 §1/§2; glossary "Controlled / uncontrolled", "Request"; EVD-EDGE-01
// ADR 04 §3 and ADR 05 Amendments 2026-12-01: neither callback is waited for beyond its synchronous part.
/// <summary>
/// Represents a value that is either controlled by the consumer or held by the part, and runs the requests that change it.
/// </summary>
/// <typeparam name="T">The type of the value.</typeparam>
/// <remarks>
/// <para>
/// The value is controlled if and only if its parameter was supplied at the first parameter set, and it stays so for the
/// lifetime of the part. Supplying or removing the parameter later only raises a development warning that the component
/// is switching between controlled and uncontrolled, and a removed controlled value falls back to the initial default.
/// </para>
/// <para>
/// A request runs <c>OnValueChange(args)</c>, stops if the details were canceled, then runs <c>ValueChanged(value)</c> and
/// commits when uncontrolled; the caller runs the follow-up effects when <see cref="RequestAsync"/> returns
/// <see langword="true"/>. <see cref="NotifyAsync"/> and <see cref="CommitAsync"/> are the two halves for a request that
/// continues into a parent. Neither callback is waited for beyond its synchronous part: a cancel after the callback's
/// first <see langword="await"/> is too late, as in Base UI.
/// </para>
/// <para>
/// Development warnings go to the logger only while the <c>Iodine.Headless.Blazor.DevelopmentWarnings</c> switch is on; each
/// distinct message is logged once per instance.
/// </para>
/// </remarks>
public sealed class Controlled<T>
{
    private static readonly Task<bool> s_trueTask = Task.FromResult(true);
    private static readonly Task<bool> s_falseTask = Task.FromResult(false);

    private readonly string name;
    private readonly string state;
    private readonly ILogger? logger;

    // ADR 05 Amendments 2026-12-01 (review item 2): the part that created this value while its parameters were set, which
    // takes the failure of a callback's rest when the request runs outside any part's dispatch.
    private readonly IConsumerTaskOwner? owner;
    private bool initialized;
    private bool isControlled;
    private bool controlledSupplied;

    // Whether the parameters were set since the last request began, and the request whose answer waits for a render (HoldUntilAnswered).
    private bool answered;
    private HeldRequest? held;
    private T controlledValue = default!;
    private T uncontrolledValue = default!;
    private bool initialDefaultSupplied;
    private T initialDefault = default!;
    private HashSet<string>? loggedWarnings;

    // EVD-EDGE-01/02
    /// <summary>
    /// Initializes a new instance of the <see cref="Controlled{T}"/> class.
    /// </summary>
    /// <param name="name">The component name used in development warnings, such as <c>SwitchRoot</c>.</param>
    /// <param name="state">The name of the value used in development warnings, such as <c>checked</c>. The default is <c>value</c>.</param>
    /// <param name="logger">The logger that receives development warnings, or <see langword="null"/> to write none.</param>
    /// <exception cref="ArgumentNullException"><paramref name="name"/> or <paramref name="state"/> is <see langword="null"/>.</exception>
    public Controlled(string name, string state = "value", ILogger? logger = null)
        : this(name, state, logger, ConsumerTasks.CurrentOwner)
    {
    }

    /// <summary>
    /// Initializes a new instance of the <see cref="Controlled{T}"/> class whose requests route the failures of their
    /// callbacks' rests to <paramref name="owner"/>.
    /// </summary>
    /// <param name="name">The component name used in development warnings.</param>
    /// <param name="state">The name of the value used in development warnings.</param>
    /// <param name="logger">The logger that receives development warnings, or <see langword="null"/>.</param>
    /// <param name="owner">The owner of the value's requests, or <see langword="null"/> for none.</param>
    /// <exception cref="ArgumentNullException"><paramref name="name"/> or <paramref name="state"/> is <see langword="null"/>.</exception>
    internal Controlled(string name, string state, ILogger? logger, IConsumerTaskOwner? owner)
    {
        ArgumentNullException.ThrowIfNull(name);
        ArgumentNullException.ThrowIfNull(state);
        this.name = name;
        this.state = state;
        this.logger = logger;
        this.owner = owner;
    }

    /// <summary>
    /// Gets a value indicating whether the value parameter was supplied at the first parameter set.
    /// </summary>
    /// <value><see langword="true"/> if the value is controlled by the consumer; otherwise, <see langword="false"/>. The value is fixed for the lifetime of the instance.</value>
    public bool IsControlled => isControlled;

    // EVD-STA-03
    /// <summary>
    /// Gets the current value.
    /// </summary>
    /// <value>
    /// The controlled parameter while the value is controlled and the parameter is supplied; otherwise, the uncontrolled
    /// value, initialized from the default parameter as supplied (a delegate is stored, never invoked).
    /// </value>
    public T Value => isControlled && controlledSupplied ? controlledValue : uncontrolledValue;

    // ADR 05 Amendments 2026-12-25, "a request whose answer waits for a render".
    /// <summary>Gets a value indicating whether the render that brings the last request's answer is held back.</summary>
    internal bool AwaitsAnswer => held is not null;

    /// <summary>Gets a value indicating whether the parameters were set since the last request's callbacks began, or it had none to answer it.</summary>
    internal bool Answered => answered;

    /// <summary>Gets the value the next request starts from.</summary>
    /// <value>The value of the last request while the render that brings its answer is held back; otherwise, <see cref="Value"/>.</value>
    internal T Latest => held is { } request ? request.Value : Value;

    /// <summary>
    /// Reads the value and default parameters from a parameter set.
    /// </summary>
    /// <param name="parameters">The parameters passed to <see cref="ComponentBase.SetParametersAsync(ParameterView)"/>.</param>
    /// <param name="valueParameterName">The name of the value parameter, such as <c>Checked</c>.</param>
    /// <param name="defaultValueParameterName">The name of the default parameter, such as <c>DefaultChecked</c>.</param>
    /// <remarks>Call it from <see cref="ComponentBase.SetParametersAsync(ParameterView)"/> before the base call, on every parameter set. It calls <see cref="Update"/>.</remarks>
    public void SetParameters(ParameterView parameters, string valueParameterName, string defaultValueParameterName)
    {
        bool valueSupplied = parameters.TryGetValue(valueParameterName, out T? value);
        bool defaultValueSupplied = parameters.TryGetValue(defaultValueParameterName, out T? defaultValue);
        Update(valueSupplied, value!, defaultValueSupplied, defaultValue!);
    }

    // EVD-EDGE-01/02
    /// <summary>
    /// Records one parameter set in raw form: whether each parameter was supplied, and its value.
    /// </summary>
    /// <param name="valueSupplied"><see langword="true"/> if the value parameter was supplied; otherwise, <see langword="false"/>.</param>
    /// <param name="value">The value parameter, used only when <paramref name="valueSupplied"/> is <see langword="true"/>.</param>
    /// <param name="defaultValueSupplied"><see langword="true"/> if the default parameter was supplied; otherwise, <see langword="false"/>.</param>
    /// <param name="defaultValue">The default parameter, used only when <paramref name="defaultValueSupplied"/> is <see langword="true"/>.</param>
    /// <remarks>
    /// The first call fixes <see cref="IsControlled"/> and the uncontrolled value. Later calls track the controlled value and
    /// raise the development warnings for a mode switch and for a default that changes after the first parameter set.
    /// </remarks>
    public void Update(bool valueSupplied, T value, bool defaultValueSupplied, T defaultValue)
    {
        controlledSupplied = valueSupplied;
        controlledValue = valueSupplied ? value : default!;
        answered = true;
        held = null;
        if (!initialized)
        {
            initialized = true;
            isControlled = valueSupplied;
            initialDefaultSupplied = defaultValueSupplied;
            initialDefault = defaultValueSupplied ? defaultValue : default!;
            uncontrolledValue = initialDefault;
            return;
        }

        if (logger is null || !DevelopmentWarnings.IsEnabled)
        {
            return;
        }

        if (isControlled != valueSupplied)
        {
            Warn(string.Join(
                '\n',
                $"A component is changing the {(isControlled ? "" : "un")}controlled {state} state of {name} to be {(isControlled ? "un" : "")}controlled.",
                "Elements should not switch from uncontrolled to controlled (or vice versa).",
                $"Decide between using a controlled or uncontrolled {name} element for the lifetime of the component.",
                "The nature of the state is determined during the first render. It's considered controlled if the value is not `undefined`.",
                "More info: https://fb.me/react-controlled-components"));
        }

        if (!isControlled && !SameForDevelopment(initialDefaultSupplied, initialDefault, defaultValueSupplied, defaultValue))
        {
            Warn($"A component is changing the default {state} state of an uncontrolled {name} after being initialized. To suppress this warning opt to use a controlled {name}.");
        }
    }

    // UTL-STA-04, EVD-STA-04
    /// <summary>
    /// Stores a value when the value is uncontrolled.
    /// </summary>
    /// <param name="value">The value to store.</param>
    /// <remarks>Does nothing when the value is controlled.</remarks>
    public void SetValueIfUncontrolled(T value)
    {
        if (!isControlled)
        {
            uncontrolledValue = value;
        }
    }

    // EVD-ALG-03 step 2; ADR 04 §3 applied to change callbacks (ADR 05 Amendments 2026-12-01)
    /// <summary>
    /// Runs the first half of a request: invokes <paramref name="onValueChange"/> with the requested value and its details.
    /// </summary>
    /// <param name="value">The requested value.</param>
    /// <param name="details">The request's details.</param>
    /// <param name="onValueChange">The consumer's change callback.</param>
    /// <returns>
    /// A task whose result is <see langword="true"/> unless <paramref name="details"/> was canceled in the synchronous part
    /// of the callback; it completes as soon as that part returns.
    /// </returns>
    /// <exception cref="ArgumentNullException"><paramref name="details"/> is <see langword="null"/>.</exception>
    /// <remarks>
    /// <para>
    /// A part whose request continues into a parent (a toggle into its group) calls this, then the parent's request with the
    /// same details, then <see cref="CommitAsync"/> only if neither was canceled.
    /// </para>
    /// <para>
    /// As with Base UI's synchronous <c>onValueChange</c>, only the synchronous part of the callback can cancel: the cancel
    /// is read when the call returns, and a <c>Cancel()</c> after the callback's first <see langword="await"/> changes
    /// nothing. The rest of an asynchronous callback runs on, observed by the part's event dispatch that started the request
    /// or, for a request a module's decision or report started, by the part that created this value, so its failure still
    /// reaches that part's error boundary or the renderer. A callback that throws, or whose task has already failed when the
    /// call returns, fails the request.
    /// </para>
    /// </remarks>
    public Task<bool> NotifyAsync(T value, ChangeEventDetails details, EventCallback<ValueChangeEventArgs<T>> onValueChange)
    {
        ArgumentNullException.ThrowIfNull(details);
        answered = !onValueChange.HasDelegate;
        if (!onValueChange.HasDelegate)
        {
            return details.IsCanceled ? s_falseTask : s_trueTask;
        }

        return NotifySlowAsync(value, details, onValueChange);
    }

    /// <summary>
    /// Runs the second half of a request: invokes <paramref name="valueChanged"/>, then stores the value when uncontrolled.
    /// </summary>
    /// <param name="value">The value to commit.</param>
    /// <param name="valueChanged">The binding callback of <c>@bind-Value</c>.</param>
    /// <returns>A task that completes when the synchronous part of the callback has run and the value is stored.</returns>
    /// <remarks>
    /// The value is stored as soon as the synchronous part of the callback returns, so an asynchronous
    /// <c>@bind-Value:after</c> does not hold it; the rest of the callback is observed by the dispatch that started the
    /// request, as with <see cref="NotifyAsync"/>.
    /// </remarks>
    public Task CommitAsync(T value, EventCallback<T> valueChanged)
    {
        if (!valueChanged.HasDelegate)
        {
            SetValueIfUncontrolled(value);
            HoldUntilAnswered(value);
            return Task.CompletedTask;
        }

        return CommitSlowAsync(value, valueChanged);
    }

    // EVD-ALG-03 with ADR 05 §2's added step; ADR 05 Amendments 2026-10-18, item 2
    /// <summary>
    /// Runs one request: the change callback, then, unless the details were canceled, the binding callback and the commit.
    /// </summary>
    /// <param name="value">The requested value.</param>
    /// <param name="details">The request's details.</param>
    /// <param name="onValueChange">The consumer's change callback, invoked first.</param>
    /// <param name="valueChanged">The binding callback of <c>@bind-Value</c>, invoked when the request is not canceled.</param>
    /// <param name="nativeTextEdit"><see langword="true"/> if the request comes from a native text edit on a text control; otherwise, <see langword="false"/>.</param>
    /// <returns>A task whose result is <see langword="true"/> if the request was applied, so the caller runs its follow-up effects; otherwise, <see langword="false"/>.</returns>
    /// <exception cref="ArgumentNullException"><paramref name="details"/> is <see langword="null"/>.</exception>
    /// <remarks>
    /// When <paramref name="nativeTextEdit"/> is <see langword="true"/> and the value is uncontrolled, a canceled request still
    /// invokes <paramref name="valueChanged"/> and commits, because the browser has already changed the text, and returns
    /// <see langword="false"/> so the follow-up effects stay suppressed. When the value is controlled, the flag changes nothing.
    /// </remarks>
    public Task<bool> RequestAsync(
        T value,
        ChangeEventDetails details,
        EventCallback<ValueChangeEventArgs<T>> onValueChange,
        EventCallback<T> valueChanged,
        bool nativeTextEdit = false)
    {
        ArgumentNullException.ThrowIfNull(details);
        if (!onValueChange.HasDelegate && !valueChanged.HasDelegate)
        {
            if (!details.IsCanceled)
            {
                SetValueIfUncontrolled(value);
                return s_trueTask;
            }

            if (nativeTextEdit && !isControlled)
            {
                SetValueIfUncontrolled(value);
            }

            return s_falseTask;
        }

        return RequestSlowAsync(value, details, onValueChange, valueChanged, nativeTextEdit);
    }

    /// <summary>Runs <see cref="NotifyAsync"/> for a part that has to know how long the callback runs.</summary>
    /// <param name="value">The requested value.</param>
    /// <param name="details">The request's details.</param>
    /// <param name="onValueChange">The consumer's change callback.</param>
    /// <param name="callback">The callback's task. Its failure is observed here.</param>
    /// <returns>The task of <see cref="NotifyAsync"/>.</returns>
    internal Task<bool> NotifyTrackedAsync(T value, ChangeEventDetails details, EventCallback<ValueChangeEventArgs<T>> onValueChange, out Task callback)
    {
        callback = Task.CompletedTask;
        if (!onValueChange.HasDelegate)
        {
            return NotifyAsync(value, details, onValueChange);
        }

        answered = false;
        callback = onValueChange.InvokeAsync(new ValueChangeEventArgs<T>(value, details));
        return NotifySlowAsync(callback, details);
    }

    /// <summary>Runs <see cref="CommitAsync"/> for a part that has to know how long the callback runs.</summary>
    /// <param name="value">The value to commit.</param>
    /// <param name="valueChanged">The binding callback of <c>@bind-Value</c>.</param>
    /// <param name="callback">The callback's task. Its failure is observed here.</param>
    /// <returns>The task of <see cref="CommitAsync"/>.</returns>
    internal Task CommitTrackedAsync(T value, EventCallback<T> valueChanged, out Task callback)
    {
        callback = Task.CompletedTask;
        if (!valueChanged.HasDelegate)
        {
            return CommitAsync(value, valueChanged);
        }

        answered = false;
        callback = valueChanged.InvokeAsync(value);
        return CommitSlowAsync(value, callback);
    }

    private async Task<bool> NotifySlowAsync(T value, ChangeEventDetails details, EventCallback<ValueChangeEventArgs<T>> onValueChange)
    {
        await ConsumerTasks.SynchronousPart(onValueChange.InvokeAsync(new ValueChangeEventArgs<T>(value, details)), owner);
        return !details.IsCanceled;
    }

    private async Task<bool> NotifySlowAsync(Task callback, ChangeEventDetails details)
    {
        await ConsumerTasks.SynchronousPart(callback, owner);
        return !details.IsCanceled;
    }

    private async Task CommitSlowAsync(T value, EventCallback<T> valueChanged)
    {
        answered = false;
        await ConsumerTasks.SynchronousPart(valueChanged.InvokeAsync(value), owner);
        SetValueIfUncontrolled(value);
        HoldUntilAnswered(value);
    }

    private async Task CommitSlowAsync(T value, Task callback)
    {
        await ConsumerTasks.SynchronousPart(callback, owner);
        SetValueIfUncontrolled(value);
        HoldUntilAnswered(value);
    }

    // Blazor Server holds renders back while ten batches wait for the page's acknowledgement, so the consumer has stored the value and its
    // parameter comes later. A second request in between starts from what the first one asked for, as in Base UI, where the consumer has
    // rendered by then. What the part shows stays the consumer's value.
    /// <summary>Keeps the requested value as the <see cref="Latest"/> one until the render that brings the consumer's answer has run.</summary>
    /// <param name="value">The value the consumer's callbacks received.</param>
    private void HoldUntilAnswered(T value)
    {
        // No callback, no answer: a consumer without one renders nothing for the request.
        if (answered || !isControlled || owner is not IControlledValueOwner part)
        {
            return;
        }

        Task answer = part.ReachAnswerAsync(this);
        if (answer.IsCompleted)
        {
            return;
        }

        bool waits = ReferenceEquals(held?.Answer, answer);
        held = new HeldRequest(value, answer);
        if (!waits)
        {
            _ = TakeAnswerAsync(answer);
        }
    }

    // A parameter has ended the wait by then; without one the consumer kept its value.
    private async Task TakeAnswerAsync(Task answer)
    {
        await answer;
        if (ReferenceEquals(held?.Answer, answer))
        {
            held = null;
        }
    }

    private async Task<bool> RequestSlowAsync(
        T value,
        ChangeEventDetails details,
        EventCallback<ValueChangeEventArgs<T>> onValueChange,
        EventCallback<T> valueChanged,
        bool nativeTextEdit)
    {
        if (await NotifyAsync(value, details, onValueChange))
        {
            await CommitAsync(value, valueChanged);
            return true;
        }

        if (nativeTextEdit && !isControlled)
        {
            await CommitAsync(value, valueChanged);
        }

        return false;
    }

    // Base UI compares JSON serializations (EVD-EDGE-02/03), which the port cannot produce for an arbitrary T without
    // reflection. Equal by EqualityComparer<T>.Default, by structure for arrays and tuples, or item by item for other
    // sequences counts as equal; a comparison that throws counts as equal, as two "__unserializable__" strings would.
    private static bool SameForDevelopment(bool leftSupplied, T left, bool rightSupplied, T right)
    {
        if (leftSupplied != rightSupplied)
        {
            return false;
        }

        try
        {
            if (EqualityComparer<T>.Default.Equals(left, right))
            {
                return true;
            }

            if (left is IStructuralEquatable structural && right is not null)
            {
                return structural.Equals(right, StructuralComparisons.StructuralEqualityComparer);
            }

            if (left is IEnumerable leftItems and not string && right is IEnumerable rightItems and not string)
            {
                return leftItems.Cast<object?>().SequenceEqual(rightItems.Cast<object?>());
            }

            return false;
        }
        catch (Exception)
        {
            return true;
        }
    }

    private void Warn(string message)
    {
        loggedWarnings ??= new HashSet<string>(StringComparer.Ordinal);
        if (loggedWarnings.Add(message))
        {
            DevelopmentWarnings.Write(logger!, message);
        }
    }

    private sealed record HeldRequest(T Value, Task Answer);
}
