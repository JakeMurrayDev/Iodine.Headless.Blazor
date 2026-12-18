using System.Diagnostics.CodeAnalysis;
using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor.Rendering;

// ADR 16 Amendments 2026-12-12: a part skips the re-render its parent asks for when nothing else changed and its content
// captures nothing, unless the app turns the skip off with the SwitchName switch. Such content can still read static data
// (`DateTime.Now`, a static store), and it then keeps its last render where Blazor would render it again; a change of the
// current culture renders it again (PartIdGenerator.HasNewConfiguration).
/// <summary>
/// Decides whether a part may skip re-rendering a fragment its parent passed again, and holds the runtime switch that turns
/// that skip off.
/// </summary>
/// <remarks>
/// The skip is on unless the app sets the <see cref="SwitchName"/> switch to <see langword="false"/>, with
/// <see cref="AppContext.SetSwitch(string, bool)"/> before the first render or with
/// <c>&lt;RuntimeHostConfigurationOption Include="Iodine.Headless.Blazor.SkipStaticContentRenders" Value="false" /&gt;</c>.
/// </remarks>
internal static class PartRenderFragments
{
    /// <summary>Represents the name of the runtime switch that turns the static-content skip off when set to <see langword="false"/>.</summary>
    internal const string SwitchName = "Iodine.Headless.Blazor.SkipStaticContentRenders";

    // 0 until read, then 1 (on) or -1 (off): read once, since an app sets the switch before it renders and a lookup per part render costs a lock.
    private static int s_skipState;

    /// <summary>Gets a value indicating whether a part may skip re-rendering content that captures nothing.</summary>
    /// <value><see langword="true"/> unless the <see cref="SwitchName"/> switch is set to <see langword="false"/>.</value>
    [FeatureSwitchDefinition(SwitchName)]
    internal static bool SkipEnabled
    {
        get
        {
            int state = s_skipState;
            if (state == 0)
            {
                state = AppContext.TryGetSwitch(SwitchName, out bool enabled) && !enabled ? -1 : 1;
                s_skipState = state;
            }

            return state > 0;
        }
    }

    /// <summary>Determines whether a part may skip re-rendering <paramref name="fragment"/> when nothing else changed.</summary>
    /// <param name="fragment">The fragment to inspect.</param>
    /// <returns>
    /// <see langword="true"/> when the fragment is <see langword="null"/>, or when the skip is on (<see cref="SkipEnabled"/>) and
    /// the fragment is a static method or a compiler-cached non-capturing lambda; otherwise, <see langword="false"/>.
    /// </returns>
    public static bool CanSkip(Delegate? fragment)
    {
        if (fragment is null)
        {
            return true;
        }

        if (!SkipEnabled)
        {
            return false;
        }

        object? target = fragment.Target;
        return target is null || string.Equals(target.GetType().Name, "<>c", StringComparison.Ordinal);
    }

    /// <summary>Forgets the switch's value, so the next read takes it again: for a test that sets the switch.</summary>
    internal static void ResetSwitch() => s_skipState = 0;
}
