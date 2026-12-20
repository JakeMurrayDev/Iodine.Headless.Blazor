using System.Globalization;
using Iodine.Headless.Blazor.Interop;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.Logging;
using Microsoft.JSInterop;

namespace Iodine.Headless.Blazor.Rendering;

// ADR 02 decision 5; RND-DOM-27..31. Issue 90 (design point 10-90a (a), refined as (a2), chosen by the user 2026-11-30): one
// generator serves one runtime (a Server circuit, or the WebAssembly application), so a page with a Server island and a
// WebAssembly island drew the same ids and tokens in both. A PartIdScope sets its runtime's scope, after which the ids read
// `base-ui-<scope>-<n>`; the count continues, so ids drawn before stay unique too.
/// <summary>Provides the generated ids of parts, in the form <c>base-ui-&lt;n&gt;</c>, or <c>base-ui-&lt;scope&gt;-&lt;n&gt;</c> under a <see cref="PartIdScope"/>.</summary>
/// <remarks>
/// Every part that may need an id draws one at its first render, in render order, whether or not the consumer supplied
/// one.
/// <see cref="Microsoft.Extensions.DependencyInjection.IodineHeadlessBlazorServiceCollectionExtensions.AddIodineHeadlessBlazor"/>
/// registers this class as a scoped service so prerender and the interactive pass count from the same origin.
/// </remarks>
public sealed class PartIdGenerator
{
    // ADR 08 §4
    /// <summary>Represents the prefix of every generated id.</summary>
    /// <remarks>The prefix is a DOM-level literal that keeps Base UI's form.</remarks>
    public const string Prefix = "base-ui-";

    private const int CachedCount = 256;

    private static readonly string[] s_defaultIds = CreateDefaultIds();

    private string prefix = Prefix;
    private int last;
    private CultureInfo? culture;
    private CultureInfo? uiCulture;

    /// <summary>Gets the scope a <see cref="PartIdScope"/> set for this generator's runtime.</summary>
    /// <value>The scope's prefix, for example <c>w</c>; <see langword="null"/> while no scope is set.</value>
    internal string? Scope { get; private set; }

    // Re-review item 3 (ADR 05 Amendments 2026-12-01): every part injects this scoped service, so it carries the logger a
    // part's unhandled consumer-callback failures go to, created once per scope by AddIodineHeadlessBlazor.
    /// <summary>Gets the logger of consumer-callback failures a part of this scope can no longer dispatch.</summary>
    internal ILogger? ConsumerFailureLogger { get; init; }

    // Issue 553 (ADR 04 Amendments 2026-12-20): every part injects this scoped service, so it carries the runtime whose handles
    // a part moves when its element is replaced.
    /// <summary>Gets the JavaScript runtime of this scope.</summary>
    /// <value>The runtime, or <see langword="null"/> where none is registered.</value>
    internal IJSRuntime? JSRuntime { get; init; }

    // ADR 16 rule 11: the skip of static content must not stop a root's setting on its way down. A part below that derives
    // something from the setting while its parameters are set (an item's disabled registration, a popup's side) hears of it
    // only there, as Blazor would have it, so a root that received another setting counts it here and no part skips its next
    // parameter pass. The controlled values (an open state, a value) are not counted: they reach the parts through the stores.
    /// <summary>Gets the number of times a root of this runtime received another setting than its controlled value.</summary>
    /// <value>It wraps; a part compares it with the number it saw at its last parameter set.</value>
    internal ushort Configuration { get; private set; }

    /// <summary>Draws the next id.</summary>
    /// <returns>
    /// <see cref="Prefix"/> followed by the next number of this generator, starting at 1 (<c>base-ui-1</c>); under a
    /// <see cref="PartIdScope"/>, <see cref="Prefix"/>, the scope, a hyphen and the next number (<c>base-ui-w-2</c>).
    /// </returns>
    public string Next()
    {
        int next = ++last;
        if (Scope is null && (uint)(next - 1) < (uint)s_defaultIds.Length)
        {
            return s_defaultIds[next - 1];
        }

        return string.Create(CultureInfo.InvariantCulture, $"{prefix}{next}");
    }

    /// <summary>Records that a root received another setting, so that every part renders at its next parameter set.</summary>
    internal void ConfigurationChanged() => Configuration = unchecked((ushort)(Configuration + 1));

    /// <summary>Notes that a part's element was replaced, when a handle is on the old one.</summary>
    /// <param name="part">The part.</param>
    /// <param name="previous">The reference id or element id of the old element.</param>
    /// <param name="id">The id of a substitute callback's new element, or <see langword="null"/> for the part's element.</param>
    /// <returns><see langword="true"/> when the part has handles to move at its next after-render.</returns>
    internal bool ElementReplaced(IElementOwner part, string previous, string? id = null)
    {
        if (JSRuntime is null)
        {
            return false;
        }

        ElementHandles handles = ElementHandles.For(JSRuntime);
        if (id is null)
        {
            handles.Replaced(previous, part);
        }

        if (!handles.Any(previous))
        {
            return false;
        }

        handles.Defer(part, previous, id);
        return true;
    }

    /// <summary>Moves the handles of a part's replaced element to its element now.</summary>
    /// <param name="part">The part.</param>
    /// <param name="element">The part's element, or <see langword="null"/> when it has none now.</param>
    /// <returns><see langword="true"/> when nothing is left to move; <see langword="false"/> while the part has no element to move them to.</returns>
    internal bool MoveReplaced(object part, ElementReference? element) =>
        JSRuntime is null || ElementHandles.Find(JSRuntime) is not { } handles || handles.MoveDeferred(part, element);

    /// <summary>Drops the move of a part that leaves.</summary>
    /// <param name="part">The part.</param>
    internal void ForgetReplaced(object part)
    {
        if (JSRuntime is not null)
        {
            ElementHandles.Find(JSRuntime)?.Forget(part);
        }
    }

    // Static content that reads a resource string or formats a number captures nothing, so the culture it was rendered in
    // counts as a setting: an app that changes its language without a reload shows the new one at its next render.
    /// <summary>Determines whether a root received another setting, or the culture changed, since <paramref name="seen"/>, which takes the current number.</summary>
    /// <param name="seen">The number the caller saw at its last parameter set.</param>
    /// <returns><see langword="true"/> if the number differs.</returns>
    internal bool HasNewConfiguration(ref ushort seen)
    {
        CultureInfo currentCulture = CultureInfo.CurrentCulture;
        CultureInfo currentUICulture = CultureInfo.CurrentUICulture;
        if (!ReferenceEquals(culture, currentCulture) || !ReferenceEquals(uiCulture, currentUICulture))
        {
            culture = currentCulture;
            uiCulture = currentUICulture;
            ConfigurationChanged();
        }

        ushort current = Configuration;
        if (seen == current)
        {
            return false;
        }

        seen = current;
        return true;
    }

    /// <summary>Sets this runtime's scope, unless a different one is already set.</summary>
    /// <param name="scope">The prefix of the <see cref="PartIdScope"/>.</param>
    /// <returns><see langword="true"/> when the scope is now <paramref name="scope"/>; <see langword="false"/> when another scope stays.</returns>
    internal bool TrySetScope(string scope)
    {
        if (Scope is null)
        {
            Scope = scope;
            prefix = Prefix + scope + "-";
            return true;
        }

        return string.Equals(Scope, scope, StringComparison.Ordinal);
    }

    private static string[] CreateDefaultIds()
    {
        string[] ids = new string[CachedCount];
        for (int i = 0; i < CachedCount; i++)
        {
            ids[i] = string.Create(CultureInfo.InvariantCulture, $"{Prefix}{i + 1}");
        }

        return ids;
    }
}
