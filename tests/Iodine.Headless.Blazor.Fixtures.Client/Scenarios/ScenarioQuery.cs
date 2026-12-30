using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor.Fixtures.Client.ScenarioFixtures;

/// <summary>Reads a scenario page's query, such as <c>?latency=300</c>.</summary>
internal static class ScenarioQuery
{
    /// <summary>Reads a number from the page's query.</summary>
    /// <param name="navigation">The page's navigation manager.</param>
    /// <param name="name">The query parameter's name.</param>
    /// <param name="fallback">The value when the query does not have it.</param>
    /// <returns>The number.</returns>
    internal static int Number(NavigationManager navigation, string name, int fallback) =>
        int.TryParse(Text(navigation, name), out int value) ? value : fallback;

    /// <summary>Reads a text from the page's query.</summary>
    /// <param name="navigation">The page's navigation manager.</param>
    /// <param name="name">The query parameter's name.</param>
    /// <returns>The text, or <see langword="null"/>.</returns>
    internal static string? Text(NavigationManager navigation, string name)
    {
        foreach (string pair in new Uri(navigation.Uri).Query.TrimStart('?').Split('&'))
        {
            int equals = pair.IndexOf('=', StringComparison.Ordinal);
            if (equals > 0 && pair[..equals] == name)
            {
                return Uri.UnescapeDataString(pair[(equals + 1)..]);
            }
        }

        return null;
    }
}
