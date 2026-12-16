using System.Globalization;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;

namespace Iodine.Headless.Blazor.Fixtures.Client.PopupFixtures;

/// <summary>
/// The base of every fixture the shared popup suites run on (tests/browser/suites/; ADR 06 Amendments 2026-10-27, design
/// point 7 of M4 track 1, settled by the orchestrator 2026-10-27), inherited by the popup families' fixtures. It reads the
/// case and its options from the query (<c>?case=controlled&amp;open=true</c>), records the root's callbacks for the
/// container's data attributes, renders <c>data-attached</c> once every listed handle has attached (with
/// <c>?rearmAttached=true</c>, again after a later render lists a handle still attaching), and counts the sync button the
/// specs click as a barrier.
/// </summary>
/// <remarks>
/// The container renders <c>data-open-changes</c> (space-separated <c>open:reason</c> entries, such as
/// <c>true:trigger-press false:close-press</c>), <c>data-open-change-completes</c> (space-separated booleans) and
/// <c>data-attached</c>; the contract the helpers read is documented in tests/browser/CONTEXT.md.
/// </remarks>
public abstract class PopupSuiteFixtureBase : ComponentBase
{
    private readonly List<string> openChanges = [];
    private bool boundOpen;
    private readonly List<string> openChangeCompletes = [];
    private Dictionary<string, string>? query;

    [Inject]
    private NavigationManager Navigation { get; set; } = null!;

    private bool attachedOnce;
    private bool rearmAttached;
    private bool rearming;

    // Issue 270 (M6 track 11, granted by the orchestrator 2026-11-19): with `?rearmAttached=true` the marker also tracks the
    // attach tasks of later renders, such as a reparented trigger's new instance, so a title never proceeds on the first
    // render's attach. Without it the marker is set once, after the first interactive render.
    protected bool Attached => attachedOnce && !rearming;

    protected int Sync { get; set; }

    /// <summary>Gets the case the query names, or <c>default</c>.</summary>
    protected string Case => Query("case") ?? "default";

    /// <summary>Gets the recorded open changes as the container renders them.</summary>
    protected string OpenChanges => string.Join(' ', openChanges);

    /// <summary>Gets the recorded completions as the container renders them.</summary>
    protected string OpenChangeCompletes => string.Join(' ', openChangeCompletes);

    /// <summary>Gets the attach tasks to wait for after the first interactive render.</summary>
    protected virtual IEnumerable<Task> Attachments => [];

    /// <summary>Reads a query option.</summary>
    /// <param name="name">The option's name.</param>
    /// <returns>The option's value, or <see langword="null"/> when absent.</returns>
    protected string? Query(string name)
    {
        query ??= ParseQuery(new Uri(Navigation.Uri).Query);
        return query.TryGetValue(name, out string? value) ? value : null;
    }

    /// <summary>Reads a boolean query option: <c>true</c> or <c>1</c>.</summary>
    /// <param name="name">The option's name.</param>
    /// <returns><see langword="true"/> when the option is <c>true</c> or <c>1</c>; <see langword="null"/> when absent.</returns>
    protected bool? QueryFlag(string name) => Query(name) is { } value ? value is "true" or "1" : null;

    /// <summary>
    /// Gets the root's open state when <c>bound=true</c> keeps it on this page, as <c>@bind-Open</c> does. The page then has
    /// a control <c>page-toggle</c>, which changes it with no request, as a Save button of the page does.
    /// </summary>
    /// <value>The root's <c>Open</c> and <c>OpenChanged</c>, or <see langword="null"/> for a root that keeps its own.</value>
    protected Dictionary<string, object>? BoundOpen => QueryFlag("bound") == true
        ? new(StringComparer.Ordinal) { ["Open"] = boundOpen, ["OpenChanged"] = EventCallback.Factory.Create<bool>(this, value => boundOpen = value) }
        : null;

    /// <summary>Opens or closes the bound root from the page itself.</summary>
    protected void ToggleBoundOpen() => boundOpen = !boundOpen;

    // The suites' `pressControl` (tests/browser/suites/popupFixture.ts) presses a control marked `data-key-control` with a
    // dispatched Shift keydown, which no dismissal mode reads (a click on the control is an outside press once a real press
    // happened while open). The control acts on that key only, beside its onclick, so a real Tab on a focused control does
    // nothing (gap 11 of M4 track 5, settled by the orchestrator 2026-10-28).
    /// <summary>Wraps a control's action as its keydown handler, which runs it for the Shift key only.</summary>
    /// <param name="action">The control's action.</param>
    /// <returns>The keydown handler.</returns>
    protected static Func<KeyboardEventArgs, Task> OnShift(Func<Task> action) =>
        e => e.Key == "Shift" ? action() : Task.CompletedTask;

    /// <summary>Wraps a control's action as its keydown handler, which runs it for the Shift key only.</summary>
    /// <param name="action">The control's action.</param>
    /// <returns>The keydown handler.</returns>
    protected static Action<KeyboardEventArgs> OnShift(Action action) => e =>
    {
        if (e.Key == "Shift")
        {
            action();
        }
    };

    /// <summary>
    /// Records the root's open change; cancels an open when the case asks (<c>cancelOpen=true</c>), cancels a close
    /// (<c>cancelClose=true</c>) or a close with one reason (<c>cancelReason=</c> its literal, such as <c>outside-press</c>),
    /// lets a close's keydown propagate (<c>allowPropagation=true</c>) or keeps every close mounted until the root's unmount
    /// action (<c>retainEveryClose=true</c>).
    /// </summary>
    /// <param name="args">The root's callback arguments.</param>
    protected void RecordOpenChange(ValueChangeEventArgs<bool> args)
    {
        openChanges.Add(string.Create(CultureInfo.InvariantCulture, $"{(args.Value ? "true" : "false")}:{args.Details.Reason.ToLiteral()}"));
        if (args.Value && QueryFlag("cancelOpen") == true)
        {
            args.Details.Cancel();
        }

        // The Escape titles of tests/browser/interactions.spec.ts (M4 track 3): a close canceled, or one that lets the
        // keydown propagate.
        if (!args.Value && QueryFlag("cancelClose") == true)
        {
            args.Details.Cancel();
        }

        // ADR 04 Amendments 2026-12-04 (gap 14's last case): a consumer that cancels only the outside press's close.
        if (!args.Value && Query("cancelReason") is { } reason && string.Equals(reason, args.Details.Reason.ToLiteral(), StringComparison.Ordinal))
        {
            args.Details.Cancel();
        }

        if (!args.Value && QueryFlag("allowPropagation") == true)
        {
            args.Details.AllowPropagation();
        }

        // Issue 147's titles (M4 track 6): every close is kept mounted until the root's unmount action runs. A fixture with
        // its own `preventUnmount` (Tooltip's first close only) keeps it.
        if (!args.Value && QueryFlag("retainEveryClose") == true && args.Details is OpenChangeEventDetails details)
        {
            details.PreventUnmountOnClose();
        }

        StateHasChanged();
    }

    /// <summary>Records the root's completion.</summary>
    /// <param name="open">The completed phase.</param>
    protected void RecordOpenChangeComplete(bool open)
    {
        openChangeCompletes.Add(open ? "true" : "false");
        StateHasChanged();
    }

    /// <inheritdoc />
    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (!RendererInfo.IsInteractive)
        {
            return;
        }

        if (firstRender)
        {
            rearmAttached = QueryFlag("rearmAttached") == true;
            await Task.WhenAll(Attachments);
            attachedOnce = true;
            StateHasChanged();
            return;
        }

        if (!rearmAttached || !attachedOnce || rearming)
        {
            return;
        }

        // One snapshot per render: a fixture's attach tasks may be built anew at each read (Task.WhenAll, an async helper).
        Task attaching = Task.WhenAll(Attachments);
        if (attaching.IsCompleted)
        {
            return;
        }

        // The marker reads false from the next render until this render's attaches complete; one re-arm at a time.
        rearming = true;
        StateHasChanged();
        try
        {
            await attaching;
        }
        finally
        {
            rearming = false;
            StateHasChanged();
        }
    }

    private static Dictionary<string, string> ParseQuery(string search)
    {
        Dictionary<string, string> values = new(StringComparer.Ordinal);
        foreach (string pair in search.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            int equals = pair.IndexOf('=', StringComparison.Ordinal);
            string key = Uri.UnescapeDataString(equals < 0 ? pair : pair[..equals]);
            values[key] = equals < 0 ? "true" : Uri.UnescapeDataString(pair[(equals + 1)..]);
        }

        return values;
    }
}
