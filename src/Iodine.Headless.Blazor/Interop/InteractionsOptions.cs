using System.Text.Json.Serialization;

namespace Iodine.Headless.Blazor.Interop;

// ADR 04 §1 (the interactions row) and Amendments 2026-10-27 (decision 3: the token form and the session; the relay;
// press; Prevent; the hover timers and the delay group; Dialog's outsidePress predicates; chosen by the user
// 2026-10-27). FLT §6.3-§6.9 name the options; design point 6 of M4 track 3 (the naming table, accepted by the
// orchestrator 2026-10-27) maps them. One record per twin with one sub-record per attaching role (the FormOptions
// precedent; design point 2, settled by the orchestrator 2026-10-27). Every option is sent only when set; a role's hook sub-record left null turns that hook off. Records compare by
// value, so an unchanged render sends nothing (ADR 16 rule 7). The relay is track 1's record (OpenChangeRelay, PR 126).
/// <summary>
/// The options of the <c>interactions</c> module, sent on <c>attach</c> and on every <c>update</c>. Exactly one role is set
/// per handle: a popup root's session, a trigger, the floating element or a tooltip provider.
/// </summary>
/// <remarks>The module owns no style property, so a part leaves <see cref="TwinOptions.Style"/> unset.</remarks>
internal sealed record InteractionsOptions : TwinOptions
{
    /// <summary>Gets the token of the popup session the handle joins.</summary>
    /// <value>The token the popup root drew and cascades; it is never rendered. <see langword="null"/> for a provider.</value>
    public string? SessionToken { get; init; }

    /// <summary>Gets the last open change the popup committed, which the session handle relays as <c>openchange</c>.</summary>
    /// <value>
    /// The popup store's relay, with a close committed before it in the same batch; <see langword="null"/> for another
    /// role, or before the popup has committed a change.
    /// </value>
    public OpenChangeRelay? Relay { get; init; }

    /// <summary>Gets the options of a popup root's session handle, which has no element.</summary>
    /// <value>The session options, or <see langword="null"/> for another role.</value>
    public InteractionsSessionOptions? Session { get; init; }

    /// <summary>Gets the options of a trigger's handle.</summary>
    /// <value>The trigger options, or <see langword="null"/> for another role.</value>
    public InteractionsTriggerOptions? Trigger { get; init; }

    /// <summary>Gets the options of the floating element's handle.</summary>
    /// <value>The floating options, or <see langword="null"/> for another role.</value>
    public InteractionsFloatingOptions? Floating { get; init; }

    /// <summary>Gets the names of the popup's close parts, which the floating element's handle sends.</summary>
    /// <value>The names of <see cref="Iodine.Headless.Blazor.CloseParts"/>, or <see langword="null"/> for none and for another role.</value>
    public string? CloseParts { get; init; }

    /// <summary>Gets the options of a tooltip provider's handle, which has no element.</summary>
    /// <value>The provider options, or <see langword="null"/> for another role.</value>
    public InteractionsProviderOptions? Provider { get; init; }
}

/// <summary>The options of a popup root's session: the committed open state and the dismissal configuration.</summary>
internal sealed record InteractionsSessionOptions
{
    /// <summary>Gets a value indicating whether the popup is open.</summary>
    /// <value>The open state the popup committed.</value>
    public bool Open { get; init; }

    /// <summary>Gets the id of the trigger the popup is anchored to.</summary>
    /// <value>The trigger's id in the popup's trigger map, or <see langword="null"/> while no trigger is active.</value>
    public string? ActiveTriggerId { get; init; }

    /// <summary>Gets the session token of the enclosing popup.</summary>
    /// <value>The token the enclosing popup cascades, or <see langword="null"/> at the top level.</value>
    public string? ParentToken { get; init; }

    /// <summary>Gets the id of the popup element.</summary>
    /// <value>The id, or <see langword="null"/> while the popup renders no element.</value>
    public string? FloatingId { get; init; }

    /// <summary>Gets a value indicating whether the list shows without a popup, so the session is open and no popup ever shows it.</summary>
    /// <value><see langword="true"/> for an inline Combobox; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Inline { get; init; }

    /// <summary>Gets a value indicating whether the popup has no focus manager, so an open moves no focus into it and no key waits for one.</summary>
    /// <value><see langword="true"/> for a navigation menu, a tooltip and a preview card; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool KeepsFocus { get; init; }

    /// <summary>Gets a value indicating whether the popup is in its closing transition.</summary>
    /// <value><see langword="true"/> while the exit animation runs; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Ending { get; init; }

    /// <summary>Gets a value indicating whether the popup is mounted, which a preview card's root sends so the session clears its hovered line at the unmount.</summary>
    /// <value><see langword="true"/> while mounted; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Mounted { get; init; }

    /// <summary>Gets the number of requests the popup answered, canceled ones included.</summary>
    /// <value>A counter that moves once per request the session routed; the default 0 is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int Answered { get; init; }

    // ADR 04 Amendments 2026-12-01 (the effective open state): the module counts a trigger's request in flight until C# has
    // run it. The answer is a high-water mark, so two answers sent in one update lose no number, and the update that carries it
    // carries the commit's relay when the request committed one.
    /// <summary>Gets the number of the last trigger request the popup ran, committed or not.</summary>
    /// <value>
    /// The highest <see cref="InteractionsRequest.Request"/> or <see cref="InteractionsPress.Request"/> the popup's store has
    /// run, every lower number included; the default 0 is not sent.
    /// </value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int Ran { get; init; }

    /// <summary>Gets the dismissal configuration.</summary>
    /// <value>The configuration, or <see langword="null"/> when nothing dismisses the popup.</value>
    public InteractionsDismissOptions? Dismiss { get; init; }
}

/// <summary>The dismissal configuration of a popup: Escape and outside presses.</summary>
internal sealed record InteractionsDismissOptions
{
    /// <summary>Gets a value indicating whether Escape closes the popup.</summary>
    /// <value><see langword="false"/> to ignore Escape; <see langword="null"/>, the default, closes on Escape.</value>
    public bool? EscapeKey { get; init; }

    /// <summary>Gets a value indicating whether a press outside the popup and its triggers closes it.</summary>
    /// <value><see langword="false"/> to ignore outside presses; <see langword="null"/>, the default, closes on them.</value>
    public bool? OutsidePress { get; init; }

    /// <summary>Gets the press type an outside press is read as, per pointer type.</summary>
    /// <value>The press types, or <see langword="null"/> for <c>sloppy</c> on both.</value>
    public InteractionsPressEvents? OutsidePressEvent { get; init; }

    /// <summary>Gets a value indicating whether Escape also reaches the enclosing popups.</summary>
    /// <value><see langword="true"/> to let it bubble; <see langword="null"/>, the default, does not.</value>
    public bool? BubblesEscapeKey { get; init; }

    /// <summary>Gets a value indicating whether an outside press also reaches the enclosing popups.</summary>
    /// <value><see langword="false"/> to keep it; <see langword="null"/>, the default, lets it bubble.</value>
    public bool? BubblesOutsidePress { get; init; }

    /// <summary>Gets a value indicating whether only a primary-button press outside dismisses.</summary>
    /// <value><see langword="true"/> for a dialog; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool PrimaryButtonOnly { get; init; }

    /// <summary>Gets a value indicating whether a press with more than one touch point does not dismiss.</summary>
    /// <value><see langword="true"/> for a dialog; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool SingleTouch { get; init; }

    /// <summary>Gets the ids of the popup's own backdrops, a press on which dismisses it.</summary>
    /// <value>The ids, or <see langword="null"/> for none.</value>
    public IReadOnlyList<string>? OwnBackdropIds { get; init; }

    /// <summary>Gets a value indicating whether only the topmost open popup dismisses on an outside press.</summary>
    /// <value><see langword="true"/> for a dialog; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Topmost { get; init; }

    // DLG-KEY-04 (useDialogRoot.ts:28,84; ADR 04 Amendments 2026-12-02).
    /// <summary>Gets a value indicating whether <see cref="EscapeKey"/> is <see langword="false"/> only as a dialog's topmost gate, its open nested dialogs.</summary>
    /// <value>
    /// <see langword="true"/> while a dialog has open nested dialogs: the module keeps its Escape listener and lifts the gate
    /// once every popup nested in it has a close in flight, before this record's next update; the default
    /// <see langword="false"/> is not sent.
    /// </value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool NestedEscapeGate { get; init; }

    // M5 track 2 (ADR 04 Amendments 2026-11-03 (7)): NavigationMenu's cross-menu outside press (NavigationMenuList.tsx:54-65),
    // a branch of FLT-DIS-09.
    /// <summary>Gets the selector of the elements a press inside which is not outside the popup.</summary>
    /// <value>A CSS selector matched from the press target outward, or <see langword="null"/> for none.</value>
    public string? OutsidePressExemptSelector { get; init; }

    // M5 track 2: Combobox's exemptions (AriaCombobox.tsx:1396-1410; CMB-DIS-01), the OwnBackdropIds precedent.
    /// <summary>Gets the ids of the elements a press inside which is not outside the popup.</summary>
    /// <value>The ids, such as a combobox's Trigger, Clear, Chips and InputGroup; <see langword="null"/> for none.</value>
    public IReadOnlyList<string>? OutsidePressExemptIds { get; init; }

    // M5 track 2: ContextMenu's grace (MenuRoot.tsx:200-201, 322-333, 500-512; CTX-DIS-01); the timer is the module's.
    /// <summary>Gets the time after an open during which outside presses are ignored, unless the open came from a <c>contextmenu</c>.</summary>
    /// <value>The grace in milliseconds; the default 0 is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int OutsidePressGrace { get; init; }

    /// <inheritdoc />
    public bool Equals(InteractionsDismissOptions? other) =>
        other is not null
        && EscapeKey == other.EscapeKey
        && OutsidePress == other.OutsidePress
        && Equals(OutsidePressEvent, other.OutsidePressEvent)
        && BubblesEscapeKey == other.BubblesEscapeKey
        && BubblesOutsidePress == other.BubblesOutsidePress
        && PrimaryButtonOnly == other.PrimaryButtonOnly
        && SingleTouch == other.SingleTouch
        && Topmost == other.Topmost
        && NestedEscapeGate == other.NestedEscapeGate
        && string.Equals(OutsidePressExemptSelector, other.OutsidePressExemptSelector, StringComparison.Ordinal)
        && OutsidePressGrace == other.OutsidePressGrace
        && (ReferenceEquals(OutsidePressExemptIds, other.OutsidePressExemptIds) || (OutsidePressExemptIds is not null && other.OutsidePressExemptIds is not null && OutsidePressExemptIds.SequenceEqual(other.OutsidePressExemptIds, StringComparer.Ordinal)))
        && (ReferenceEquals(OwnBackdropIds, other.OwnBackdropIds) || (OwnBackdropIds is not null && other.OwnBackdropIds is not null && OwnBackdropIds.SequenceEqual(other.OwnBackdropIds, StringComparer.Ordinal)));

    /// <inheritdoc />
    public override int GetHashCode() => HashCode.Combine(EscapeKey, OutsidePress, OutsidePressEvent, BubblesEscapeKey, BubblesOutsidePress, PrimaryButtonOnly, SingleTouch, HashCode.Combine(Topmost, NestedEscapeGate, OutsidePressExemptSelector, OutsidePressGrace));
}

/// <summary>The press type an outside press is read as: <c>intentional</c> (a click whose press began inside the open popup's lifetime) or <c>sloppy</c> (the press itself).</summary>
/// <param name="Mouse">The press type for mouse and pen presses, or <see langword="null"/> for <c>sloppy</c>.</param>
/// <param name="Touch">The press type for touch presses, or <see langword="null"/> for <c>sloppy</c>.</param>
internal sealed record InteractionsPressEvents(string? Mouse, string? Touch);

/// <summary>The options of a trigger: its id and the hooks that run on it.</summary>
internal sealed record InteractionsTriggerOptions
{
    /// <summary>Gets the trigger's id in the popup's trigger map.</summary>
    /// <value>The id, or <see langword="null"/> for the element's <c>id</c>.</value>
    public string? TriggerId { get; init; }

    /// <summary>Gets the press-to-toggle configuration.</summary>
    /// <value>The configuration, or <see langword="null"/> when a press does not toggle.</value>
    public InteractionsClickOptions? Click { get; init; }

    /// <summary>Gets a value indicating whether a press on the trigger closes the open popup.</summary>
    /// <value><see langword="true"/> for a tooltip that closes on click; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool ReferencePress { get; init; }

    /// <summary>Gets a value indicating whether a press on a closed popup's trigger cancels a pending hover open.</summary>
    /// <value><see langword="true"/> for a tooltip that closes on click; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool CancelPendingOpenOnPress { get; init; }

    /// <summary>Gets the hover configuration.</summary>
    /// <value>The configuration, or <see langword="null"/> when hovering does nothing.</value>
    public InteractionsHoverOptions? Hover { get; init; }

    /// <summary>Gets the focus configuration.</summary>
    /// <value>The configuration, or <see langword="null"/> when focusing does nothing.</value>
    public InteractionsFocusOptions? Focus { get; init; }

    /// <summary>Gets the cursor-anchoring configuration.</summary>
    /// <value>The configuration, or <see langword="null"/> when the popup is anchored to the trigger.</value>
    public InteractionsClientPointOptions? ClientPoint { get; init; }

    /// <summary>Gets a value indicating whether the trigger records the hovered line of its text for the inline anchor.</summary>
    /// <value><see langword="true"/> for a preview card trigger; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool HoveredLine { get; init; }

    // M5 track 6 (ADR 04 Amendments 2026-11-03 (4), chosen by the user 2026-11-03; built as Amendments 2026-11-04, Menu's
    // interactions additions as built): Menu's trigger additions (MenuTrigger.tsx:121-171, 240-256; MenuRoot.tsx:640-648).
    /// <summary>Gets a menu trigger's configuration: the press-drag-release arm and the pointer move it records.</summary>
    /// <value>The configuration, or <see langword="null"/> for a trigger that is not a menu's.</value>
    public InteractionsMenuTriggerOptions? Menu { get; init; }

    // ADR 04 Amendments 2026-12-25, "a list's keys before its script".
    /// <summary>Gets a value indicating whether the keys on the trigger are a list's, which the list's own handle hears.</summary>
    /// <value><see langword="true"/> for a trigger or an input with a list handle beside this one; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool List { get; init; }

    /// <summary>Gets a value indicating whether the trigger is a Combobox's, whose own handle (<c>combobox</c>) keeps the keys pressed on it.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Field { get; init; }
}

/// <summary>The menu configuration of a trigger.</summary>
internal sealed record InteractionsMenuTriggerOptions
{
    /// <summary>Gets the id of the menu tree's root, which the popups render as <c>data-rootownerid</c>.</summary>
    /// <value>The root's id; a release over an element of the tree does not cancel the open.</value>
    public string? RootId { get; init; }

    /// <summary>Gets a value indicating whether a press arms the tree's release activation and a release elsewhere cancels the open.</summary>
    /// <value><see langword="true"/> for a top-level menu trigger; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Release { get; init; }

    /// <summary>Gets a value indicating whether a pointer move over the active trigger allows its submenus to open on hover.</summary>
    /// <value><see langword="true"/> for a menu trigger; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool TrackMouseEnter { get; init; }

    /// <summary>Gets a value indicating whether focus returning to the trigger through the guard before the open popup closes it.</summary>
    /// <value><see langword="true"/> for a submenu trigger; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool CloseOnGuardReturn { get; init; }

    // Design point 1 (a) of M5 track 8 (settled by the orchestrator 2026-11-11): MenuTrigger.tsx:120-124.
    /// <summary>Gets a value indicating whether the tree stays armed when this trigger's open ends.</summary>
    /// <value><see langword="true"/> for a menubar's trigger; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool KeepArmedWhenClosed { get; init; }
}

/// <summary>The press-to-toggle configuration of a trigger.</summary>
internal sealed record InteractionsClickOptions
{
    /// <summary>Gets the pointer event that toggles.</summary>
    /// <value><c>click</c>, <c>mousedown</c> or <c>mousedown-only</c>; <see langword="null"/>, the default, for <c>click</c>.</value>
    public string? Event { get; init; }

    /// <summary>Gets a value indicating whether a repeated press closes the popup.</summary>
    /// <value><see langword="false"/> to keep it open; <see langword="null"/>, the default, toggles.</value>
    public bool? Toggle { get; init; }

    // NAV-PTR-05, NAV-PTR-07 (ADR 04 Amendments 2026-12-02): NavigationMenuTrigger.tsx's `toggle: isActiveItem`, decided in the
    // browser, which knows the switch it just requested before C# has answered it.
    /// <summary>Gets a value indicating whether a repeated press closes only on the session's active trigger, which the module reads as the press begins.</summary>
    /// <value>
    /// <see langword="true"/> for a navigation menu's trigger, whose <see cref="Toggle"/> is then not read; the default
    /// <see langword="false"/> is not sent.
    /// </value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool ToggleActive { get; init; }

    // CMB-PTR-02, CMB-POS-01 (ComboboxTrigger.tsx:196-199), the accessibility work of 2026-12-15 and its review of 2026-12-16.
    /// <summary>Gets a value indicating whether a mousedown makes its trigger the session's reference for that press, before its toggle is decided.</summary>
    /// <value>
    /// <see langword="true"/> for a combobox's trigger, whose popup's reference is the input; the default
    /// <see langword="false"/> is not sent.
    /// </value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool TakesReference { get; init; }

    /// <summary>Gets a value indicating whether strictly mouse-like presses are ignored.</summary>
    /// <value><see langword="true"/> to ignore them; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool IgnoreMouse { get; init; }

    /// <summary>Gets a value indicating whether a press keeps a popup open that hover or focus opened.</summary>
    /// <value><see langword="false"/> to close it; <see langword="null"/>, the default, keeps it open.</value>
    public bool? StickIfOpen { get; init; }

    /// <summary>Gets a value indicating whether a press keeps a hover-opened popup open only within half a second of the hover change.</summary>
    /// <value><see langword="true"/> for a popover; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool PatientClick { get; init; }

    /// <summary>Gets the delay before a touch press opens the popup.</summary>
    /// <value>The delay in milliseconds; the default 0 is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int TouchOpenDelay { get; init; }

    /// <summary>Gets the reason of the request a press makes.</summary>
    /// <value><c>trigger-press</c> or <c>input-press</c>; <see langword="null"/>, the default, for <c>trigger-press</c>.</value>
    public string? Reason { get; init; }

    // PSH-ALG-20 (useMixedToggleClickHandler.ts:12-43; MenuTrigger.tsx:209-213); M5 track 2, for Menu and Menubar.
    /// <summary>Gets the action a <c>mousedown</c> takes elsewhere, whose following click on the trigger asks nothing.</summary>
    /// <value><c>open</c> or <c>close</c>; <see langword="null"/>, the default, for no suppression.</value>
    public string? MouseDownAction { get; init; }
}

/// <summary>The hover configuration of a trigger.</summary>
internal sealed record InteractionsHoverOptions
{
    /// <summary>Gets the delay before a hover opens the popup.</summary>
    /// <value>The delay in milliseconds, or <see langword="null"/> for none.</value>
    public int? DelayOpen { get; init; }

    /// <summary>Gets the delay before leaving closes the popup.</summary>
    /// <value>The delay in milliseconds, or <see langword="null"/> for none.</value>
    public int? DelayClose { get; init; }

    /// <summary>Gets the time the pointer must rest on the trigger before a hover opens the popup.</summary>
    /// <value>The time in milliseconds; the default 0 is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int RestMs { get; init; }

    /// <summary>Gets a value indicating whether the first pointer move over the trigger also opens the popup.</summary>
    /// <value><see langword="false"/> to open on entering only; <see langword="null"/>, the default, also opens on the first move.</value>
    public bool? Move { get; init; }

    /// <summary>Gets a value indicating whether only mouse-like pointers hover.</summary>
    /// <value><see langword="true"/> to ignore touch; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool MouseOnly { get; init; }

    /// <summary>Gets a value indicating whether leaving the trigger toward the popup keeps it open along a safe triangle.</summary>
    /// <value><see langword="true"/> for a hoverable popup; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool SafePolygon { get; init; }

    /// <summary>Gets a value indicating whether the safe triangle blocks pointer events on the rest of the page.</summary>
    /// <value><see langword="true"/> to block them; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool BlockPointerEvents { get; init; }

    /// <summary>Gets a value indicating whether leaving the trigger's subtree cancels a pending open.</summary>
    /// <value><see langword="true"/> to cancel it; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool GuardStaleOpen { get; init; }

    /// <summary>Gets a value indicating whether a nested tooltip trigger inside this trigger takes the hover over.</summary>
    /// <value><see langword="true"/> for a tooltip trigger; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool NestedTooltipTriggers { get; init; }

    /// <summary>Gets the token of the tooltip provider whose delay group the trigger belongs to.</summary>
    /// <value>The provider's token, or <see langword="null"/> outside a provider.</value>
    public string? DelayGroupToken { get; init; }

    // M5 track 2 (ADR 04 Amendments 2026-11-03 (7)): NavigationMenu's getScope (NavigationMenuTrigger.tsx:511-517) as data,
    // read on the trigger side and the floating side.
    /// <summary>Gets the selector of the trigger's nearest ancestor that the safe triangle's pointer-events lock scopes to.</summary>
    /// <value>A CSS selector, such as <c>ul</c>, matched from the trigger outward; <see langword="null"/> for the page's default scope.</value>
    public string? PointerEventsScopeSelector { get; init; }

    // M5 track 2: NavigationMenu's own lock on `mouseenter` (NavigationMenuTrigger.tsx:594-615).
    /// <summary>Gets a value indicating whether entering the trigger locks pointer events while the floating element exists.</summary>
    /// <value><see langword="true"/> for a navigation menu trigger that blocks pointer events; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool BlockPointerEventsOnEnter { get; init; }

    // M5 track 2: NavigationMenu's getHandleCloseContext (NavigationMenuTrigger.tsx:503-509, 812-845).
    /// <summary>Gets the floating element and tree node the safe triangle closes against when the popup has no positioner.</summary>
    /// <value>The context, or <see langword="null"/> for the session's published one.</value>
    public InteractionsInlineCloseContext? InlineCloseContext { get; init; }

    // M5 track 6: a submenu trigger's `shouldOpen` with a delay (MenuSubmenuTrigger.tsx:193-197; MNU-STA-12).
    /// <summary>Gets a value indicating whether a hover opens only after a pointer move over the parent menu.</summary>
    /// <value><see langword="true"/> for a submenu trigger with a delay; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool RequireParentMouseEnter { get; init; }

    // M5 track 6: a submenu trigger's hover is enabled only while its menu's hover is (MenuSubmenuTrigger.tsx:177; MNU-STA-11).
    /// <summary>Gets a value indicating whether the hover is off while the popup's pointer or click turned its hover off.</summary>
    /// <value><see langword="true"/> for a submenu trigger; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool RequireHoverEnabled { get; init; }
}

/// <summary>The floating element and tree node a trigger's safe triangle closes against when its popup has no positioner.</summary>
/// <param name="FloatingId">The <c>id</c> of the floating element, such as a navigation menu's viewport.</param>
/// <param name="NodeToken">The session token of the tree node the close is judged for, or <see langword="null"/> for the trigger's own.</param>
internal sealed record InteractionsInlineCloseContext(string FloatingId, string? NodeToken = null);

/// <summary>The focus configuration of a trigger.</summary>
/// <param name="Delay">The delay in milliseconds before a focus opens the popup, or <see langword="null"/> for none.</param>
internal sealed record InteractionsFocusOptions(int? Delay = null);

/// <summary>The cursor-anchoring configuration of a trigger.</summary>
/// <param name="Axis">The tracked axis: <c>x</c>, <c>y</c> or <c>both</c>; <see langword="null"/> for <c>both</c>.</param>
internal sealed record InteractionsClientPointOptions(string? Axis = null);

/// <summary>The options of the floating element: its tree node and its hover close.</summary>
internal sealed record InteractionsFloatingOptions
{
    /// <summary>Gets a value indicating whether the popup takes part in the popup tree.</summary>
    /// <value><see langword="false"/> to leave it out; <see langword="null"/>, the default, takes part.</value>
    public bool? Node { get; init; }

    /// <summary>Gets the hover configuration of the floating element.</summary>
    /// <value>The configuration, or <see langword="null"/> when leaving the floating element does nothing.</value>
    public InteractionsFloatingHoverOptions? Hover { get; init; }

    // M5 track 6 (ADR 04 Amendments 2026-11-03 (4), chosen by the user 2026-11-03; built as Amendments 2026-11-04, Menu's
    // interactions additions as built): Menu's floating additions (useMenuItemCommonProps.ts:89-143;
    // MenuPositioner.tsx:187-216; MenuRoot.tsx:665-678).
    /// <summary>Gets a menu popup's configuration: the tree's item hover, the sibling close and the release activation.</summary>
    /// <value>The configuration, or <see langword="null"/> for a floating element that is not a menu's.</value>
    public InteractionsMenuFloatingOptions? Menu { get; init; }
}

/// <summary>The menu configuration of a floating element.</summary>
internal sealed record InteractionsMenuFloatingOptions
{
    /// <summary>Gets a value indicating whether a pointer move over an item tells the tree, which closes other branches.</summary>
    /// <value><see langword="true"/> for a menu; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool ItemHover { get; init; }

    /// <summary>Gets the delay before hovering another item of the parent menu closes this submenu.</summary>
    /// <value>The delay in milliseconds, 0 for at once; <see langword="null"/>, the default, for a menu with no parent menu.</value>
    public int? SiblingCloseDelay { get; init; }

    /// <summary>Gets a value indicating whether releasing a press over an item activates it while the tree's release is armed.</summary>
    /// <value><see langword="true"/> for a menu; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Release { get; init; }

    /// <summary>Gets a value indicating whether a pointer move over the popup turns its hover off, as a submenu's does.</summary>
    /// <value><see langword="true"/> for a submenu; the default <see langword="false"/> is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool DisableHoverOnMove { get; init; }
}

/// <summary>The hover configuration of the floating element.</summary>
/// <param name="CloseDelay">The delay in milliseconds before leaving closes the popup, or <see langword="null"/> for none.</param>
/// <param name="RequireHoverEnabled">Whether the hover is off while the popup's pointer or click turned its hover off; the default <see langword="false"/> is not sent.</param>
internal sealed record InteractionsFloatingHoverOptions(
    int? CloseDelay = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool RequireHoverEnabled = false);

/// <summary>The options of a tooltip provider: its token and the group's delays.</summary>
internal sealed record InteractionsProviderOptions
{
    /// <summary>Gets the provider's token, which its tooltips' triggers carry.</summary>
    /// <value>The token the provider drew; it is never rendered.</value>
    public string Token { get; init; } = string.Empty;

    /// <summary>Gets the group's open delay.</summary>
    /// <value>The delay in milliseconds, or <see langword="null"/> for none.</value>
    public int? DelayOpen { get; init; }

    /// <summary>Gets the group's close delay.</summary>
    /// <value>The delay in milliseconds, or <see langword="null"/> for none.</value>
    public int? DelayClose { get; init; }

    /// <summary>Gets how long the group stays in its instant phase after its last tooltip closed.</summary>
    /// <value>The time in milliseconds; the default 0 is not sent.</value>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int Timeout { get; init; }
}
