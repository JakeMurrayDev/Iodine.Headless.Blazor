using System.Globalization;
using Iodine.Headless.Blazor.Interop;
using Iodine.Headless.Blazor.Rendering;
using Iodine.Headless.Blazor.Utilities;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;

namespace Iodine.Headless.Blazor;

// The composite item as a part uses it (CMP §6.4 and §6.5; useCompositeItem.ts, useCompositeListItem.ts). Composed into
// the part (RadioRoot in a group in M2; the M3 items), never a nested component (ADR 16 rule 10).
// - It registers the id its part renders (the generated id, or the consumer's) with the consumer's tabindex, in the batch
//   that creates the part, and unregisters on dispose (CMP-STR-01, CMP-STA-10).
// - It renders tabindex="-1" on every render (CMP-STA-15): the value under the handover at attach, unchanged afterwards, so
//   Blazor never writes the attribute the module owns from attach (ADR 04 Amendments 2026-10-22, CMP-DOM-01). The
//   pipeline merges the consumer after the part, so a consumer tabindex wins (RAD-DOM-16) and travels in the registration,
//   which the module never writes over.
// - M5 track 1 (issue 159; ADR 04 Amendments 2026-11-03 (1), chosen by the user): the registration carries the item's
//   explicit label, its text element's id and its explicit index, each sent only when set (CMP-STA-04, 06, 07, 17), so
//   the module resolves labels and C# keeps values.
// - An item registered without a tabindex (M5 track 1, issue 159; NAV-DOM-21, NAV-FOC-03, a navigation menu link) renders
//   none and says so in its registration, so the module writes none; a consumer tabindex still wins and travels.
// - After every render it asks the root to send what changed; a new element under the same id (a substitute that changed
//   its root) is reported, so the module resolves the id again. Under a substitute callback the part has no element
//   reference and a replaced element is found again only on the root's next update.
// - Option (i) of ADR 04's note of 2026-10-22, chosen by the user 2026-10-23: the consumer's onkeydown on the item. Base UI runs it
//   before the root's key handling, on the same synthetic event, so its preventBaseUIHandler() also stops the root's
//   handling (merge-props/mergeProps.ts:210-231). A key the root handles is stopped at the root and never reaches Blazor's
//   dispatcher, so a part that passes its own key handler declines the consumer's (ADR 02 Amendments 2026-10-21) and the
//   root runs it: inside the navigate decision on WebAssembly, from the module's handled-key report on Server. Any other
//   key reaches the part's own handler, which skips a key a decision already ran (the one-shot marker).
/// <summary>The composite item mechanism of one part: its registration with the nearest composite root and its initial <c>tabindex</c>.</summary>
internal sealed class CompositeItemBehavior : IDisposable, IRegistrationSlot
{
    private static readonly CompositeItemRegistration s_emptyRegistration = new(string.Empty, null);

    private readonly CompositeRootContext root;
    private readonly Action? highlightChanged;
    private EventCallback onKeyDown;
    private AttributeValue consumerKeyDown;
    private DecidedKey? decidedKeyDown;
    private string? elementId;
    private bool registered;

    /// <summary>Initializes a new instance of the <see cref="CompositeItemBehavior"/> class.</summary>
    /// <param name="context">The cascaded registry of the nearest composite root, or <see langword="null"/>.</param>
    /// <param name="part">The name of the item's part, for the error of an item outside a root.</param>
    /// <param name="onKeyDown">
    /// The part's own <c>onkeydown</c> handler, which calls <see cref="HandleKeyDownAsync"/>; the default when the part leaves
    /// the consumer's key handler on its element.
    /// </param>
    /// <param name="highlightChanged">
    /// Renders the part again when <see cref="Highlighted"/> changed; the item of a popup list passes it, a roving item
    /// leaves it out.
    /// </param>
    /// <exception cref="InvalidOperationException"><paramref name="context"/> is <see langword="null"/>.</exception>
    public CompositeItemBehavior(CompositeRootContext? context, string part, EventCallback onKeyDown = default, Action? highlightChanged = null)
    {
        root = CompositeRootContext.Require(context, part);
        this.onKeyDown = onKeyDown;
        this.highlightChanged = highlightChanged;
        Registration = s_emptyRegistration;
    }

    /// <summary>Gets the registration the root sends for this item.</summary>
    /// <value>The item's element id and its consumer <c>tabindex</c>.</value>
    public CompositeItemRegistration Registration { get; private set; }

    // ADR 04 Amendments 2026-11-03 (2), chosen by the user: the module writes the item's `data-highlighted`; this is its
    // mirror (ADR 01's RND-STA-01 row), for the item's state record, a round trip late on Server.
    /// <summary>Gets a value indicating whether the item of a popup list is highlighted, as the module last reported it.</summary>
    /// <value><see langword="true"/> while the module's highlight is on this item; <see langword="false"/> before any report.</value>
    public bool Highlighted { get; private set; }

    /// <inheritdoc />
    public int RegistrationSlot { get; set; } = -1;

    /// <summary>Gets a value indicating whether the root runs the consumer's key handler of this item.</summary>
    /// <value><see langword="true"/> when the part declines the consumer's <c>onkeydown</c> and the consumer supplied one.</value>
    internal bool HasKeyHandler => onKeyDown.HasDelegate && consumerKeyDown.IsHandler;

    /// <summary>Gets or sets the slot of the item's first occurrence in its root's reported order.</summary>
    /// <value>The slot, or -1 while the reported order does not hold the item.</value>
    internal int OrderedSlot { get; set; } = -1;

    /// <inheritdoc />
    public void Dispose()
    {
        if (!registered)
        {
            return;
        }

        registered = false;
        root.Unregister(this);
    }

    /// <summary>
    /// Registers the item, or records a change of its id, its consumer <c>tabindex</c> or its flags; called on every
    /// parameter set.
    /// </summary>
    /// <param name="id">The id the part renders on its element.</param>
    /// <param name="additionalAttributes">The part's unmatched attributes, which may hold the consumer's <c>tabindex</c>.</param>
    /// <param name="disabled">Whether the item is disabled.</param>
    /// <param name="focusableWhenDisabled">Whether the item stays navigable and can hold the tab stop while disabled.</param>
    /// <param name="omitTabIndex">Whether the item renders no <c>tabindex</c> and the module writes none, as a navigation menu link.</param>
    /// <param name="label">
    /// The item's explicit label, which typeahead matches; the empty string for no label; <see langword="null"/> to read
    /// the text of <paramref name="textId"/> or of the item's element.
    /// </param>
    /// <param name="textId">The id of the element whose text is the label when there is no explicit label.</param>
    /// <param name="index">The item's explicit index, or <see langword="null"/> for an automatic index in document order.</param>
    /// <param name="delegateButton">Whether the composite root handles the item's button activation and disabled-press suppression.</param>
    /// <param name="buttonNative">Whether a delegated button item is declared a native <c>button</c>.</param>
    /// <param name="submenuTrigger">Whether the item opens a submenu, with a list of its own.</param>
    /// <param name="closesOnClick">Whether a click on the item closes the popup the list is in.</param>
    /// <param name="ownButton">Whether the item attaches a <c>button</c> handle of its own, which acts on its keys.</param>
    public void SetRegistration(
        string? id,
        IReadOnlyDictionary<string, object>? additionalAttributes,
        bool disabled = false,
        bool focusableWhenDisabled = false,
        bool omitTabIndex = false,
        string? label = null,
        string? textId = null,
        int? index = null,
        bool delegateButton = false,
        bool buttonNative = false,
        bool submenuTrigger = false,
        bool closesOnClick = false,
        bool ownButton = false)
    {
        string elementIdValue = id ?? string.Empty;
        string? tabIndex = ConsumerTabIndex(additionalAttributes);
        if (!registered)
        {
            Registration = Create(elementIdValue, tabIndex, disabled, focusableWhenDisabled, omitTabIndex, label, textId, index, delegateButton, buttonNative, submenuTrigger, closesOnClick, ownButton);
            registered = true;
            root.Register(this);
            return;
        }

        if (!string.Equals(Registration.Id, elementIdValue, StringComparison.Ordinal)
            || !string.Equals(Registration.TabIndex, tabIndex, StringComparison.Ordinal)
            || Registration.Disabled != disabled
            || Registration.FocusableWhenDisabled != focusableWhenDisabled
            || Registration.OmitTabIndex != omitTabIndex
            || Registration.DelegateButton != delegateButton
            || Registration.ButtonNative != buttonNative
            || Registration.SubmenuTrigger != submenuTrigger
            || Registration.ClosesOnClick != closesOnClick
            || Registration.OwnButton != ownButton
            || !string.Equals(Registration.Label, label, StringComparison.Ordinal)
            || !string.Equals(Registration.TextId, textId, StringComparison.Ordinal)
            || Registration.Index != index)
        {
            string previousId = Registration.Id;
            Registration = Create(elementIdValue, tabIndex, disabled, focusableWhenDisabled, omitTabIndex, label, textId, index, delegateButton, buttonNative, submenuTrigger, closesOnClick, ownButton);
            root.RegistrationChanged(this, previousId);
        }
    }

    /// <summary>Sets the part's <c>onkeydown</c> handler lazily once a consumer supplies one.</summary>
    /// <param name="handler">The part's <c>onkeydown</c> handler.</param>
    public void SetKeyDownHandler(EventCallback handler) => onKeyDown = handler;

    /// <summary>Finds the consumer's key handler, which the part declines when it passed its own.</summary>
    /// <param name="additionalAttributes">The part's unmatched attributes.</param>
    public void SetConsumerAttributes(IReadOnlyDictionary<string, object>? additionalAttributes)
    {
        bool had = HasKeyHandler;
        consumerKeyDown = default;
        if (onKeyDown.HasDelegate && additionalAttributes is not null && additionalAttributes.TryGetValue("onkeydown", out object? value))
        {
            AttributeValue handler = AttributeValue.FromObject(value);
            if (MergeProps.IsHandler("onkeydown", handler))
            {
                consumerKeyDown = handler;
            }
        }

        if (registered && had != HasKeyHandler)
        {
            root.RegistrationChanged(this, Registration.Id);
        }
    }

    /// <summary>Determines whether the consumer's handler for an event is rendered on the item's element.</summary>
    /// <param name="eventName">The event's attribute name in lowercase.</param>
    /// <returns><see langword="false"/> for the key handler when the part runs it itself.</returns>
    public bool ForwardsConsumerHandler(string eventName)
    {
        return !(onKeyDown.HasDelegate && string.Equals(eventName, "onkeydown", StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>
    /// Adds the item's initial <c>tabindex</c>, unless it is registered without one, and the part's key handler when the
    /// consumer supplied one, to a render.
    /// </summary>
    /// <param name="attributes">The part-supplied attributes.</param>
    public void AddAttributes(AttributeList attributes)
    {
        if (!Registration.OmitTabIndex)
        {
            attributes.Set("tabindex", "-1");
        }

        if (HasKeyHandler)
        {
            attributes.Set("onkeydown", onKeyDown);
        }
    }

    /// <summary>Runs the consumer's <c>onkeydown</c> handler from the part's own, unless a decision already ran it.</summary>
    /// <param name="e">The event arguments.</param>
    /// <returns>The consumer handler's task.</returns>
    public Task HandleKeyDownAsync(KeyboardEventArgs e)
    {
        DecidedKey? pending = decidedKeyDown;
        decidedKeyDown = null;
        if (!consumerKeyDown.IsHandler || (pending is { } key && key == DecidedKey.From(e)))
        {
            return Task.CompletedTask;
        }

        return consumerKeyDown.InvokeAsync(e);
    }

    /// <summary>Reports a replaced element and asks the root to send what changed.</summary>
    /// <param name="element">The part's element, or <see langword="null"/> when it has no element reference.</param>
    /// <returns>A task that completes when the root's browser-side behavior has the change.</returns>
    public Task AfterRenderAsync(ElementReference? element)
    {
        string? current = element?.Id;
        if (current is not null)
        {
            if (elementId is not null && !string.Equals(elementId, current, StringComparison.Ordinal))
            {
                root.ElementReplaced();
            }

            elementId = current;
        }

        return root.FlushAsync();
    }

    /// <summary>Runs the consumer's key handler for a key the root handles; the root observes the task.</summary>
    /// <param name="args">The key event, shared with the root's own handler so a veto in either is seen.</param>
    /// <returns>The consumer handler's task.</returns>
    internal Task InvokeKeyHandler(KeyboardEventArgs args) => consumerKeyDown.InvokeAsync(args);

    /// <summary>Sets the mirror of the module's highlight and renders the part again when it changed.</summary>
    /// <param name="highlighted">Whether the item is highlighted.</param>
    internal void SetHighlighted(bool highlighted)
    {
        if (Highlighted == highlighted)
        {
            return;
        }

        Highlighted = highlighted;
        highlightChanged?.Invoke();
    }

    /// <summary>Records that a decision ran the consumer's key handler for a key Blazor dispatches afterwards.</summary>
    /// <param name="args">The key event.</param>
    internal void MarkDecided(KeyboardEventArgs args) => decidedKeyDown = DecidedKey.From(args);

    private static CompositeItemRegistration Create(
        string id,
        string? tabIndex,
        bool disabled,
        bool focusableWhenDisabled,
        bool omitTabIndex,
        string? label,
        string? textId,
        int? index,
        bool delegateButton,
        bool buttonNative,
        bool submenuTrigger,
        bool closesOnClick,
        bool ownButton)
    {
        return new CompositeItemRegistration(id, tabIndex, disabled, focusableWhenDisabled)
        {
            OmitTabIndex = omitTabIndex,
            DelegateButton = delegateButton,
            ButtonNative = buttonNative,
            SubmenuTrigger = submenuTrigger,
            ClosesOnClick = closesOnClick,
            OwnButton = ownButton,
            Label = label,
            TextId = textId,
            Index = index,
        };
    }

    private static string? ConsumerTabIndex(IReadOnlyDictionary<string, object>? additionalAttributes)
    {
        // Blazor's unmatched-attribute dictionary compares names ignoring case, so `tabIndex` is found too; a lookup
        // allocates nothing on the render path, where enumerating the dictionary through its interface would.
        if (additionalAttributes is null || !additionalAttributes.TryGetValue("tabindex", out object? value))
        {
            return null;
        }

        return value switch
        {
            null => null,
            string text => text,
            IFormattable formattable => formattable.ToString(null, CultureInfo.InvariantCulture),
            _ => value.ToString(),
        };
    }

    /// <summary>The key event a decision ran the consumer's handler for, matched against Blazor's dispatch of it.</summary>
    private readonly record struct DecidedKey(string Key, string Code, bool AltKey, bool CtrlKey, bool MetaKey, bool ShiftKey)
    {
        public static DecidedKey From(KeyboardEventArgs e) => new(e.Key, e.Code, e.AltKey, e.CtrlKey, e.MetaKey, e.ShiftKey);
    }
}
