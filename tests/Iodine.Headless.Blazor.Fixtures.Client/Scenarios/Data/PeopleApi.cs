namespace Iodine.Headless.Blazor.Fixtures.Client.ScenarioFixtures;

/// <summary>A person the data screen manages.</summary>
/// <param name="Id">The stable id.</param>
/// <param name="Name">The name.</param>
/// <param name="Team">The team's name.</param>
public sealed record Person(int Id, string Name, string Team);

/// <summary>
/// The people API: a search that answers after a delay, slower for a shorter query, so the answer to what was typed first
/// arrives last; the query <c>error</c> fails.
/// </summary>
public sealed class PeopleApi(int latency)
{
    private static readonly string[] s_first =
        ["Ada", "Alan", "Barbara", "Claude", "Donald", "Edsger", "Frances", "Grace", "Hedy", "Ivan", "Jean", "Katherine", "Linus", "Margaret", "Niklaus", "Radia"];

    private static readonly string[] s_last =
        ["Allen", "Bartik", "Clarke", "Dijkstra", "Engelbart", "Floyd", "Goldberg", "Hopper", "Iverson", "Johnson", "Knuth", "Lamarr", "Moore", "Naur", "Ousterhout", "Perlman", "Ritchie", "Shannon", "Turing", "Ullman"];

    /// <summary>Gets the team names.</summary>
    public static IReadOnlyList<string> Teams { get; } = ["Compilers", "Networks", "Graphics"];

    /// <summary>Gets the searches that were sent.</summary>
    public int Searches { get; private set; }

    /// <summary>Gets the searches whose request was canceled before it was answered.</summary>
    public int Canceled { get; private set; }

    /// <summary>Creates 640 people, each with a name of its own.</summary>
    /// <returns>The people.</returns>
    public static List<Person> All() =>
    [
        .. Enumerable.Range(0, 640).Select(index =>
            new Person(index + 1, $"{s_first[index % 16]} {s_last[index / 16 % 20]}{(index >= 320 ? " II" : string.Empty)}", Teams[index % 3])),
    ];

    /// <summary>Searches the people by name.</summary>
    /// <param name="query">The text to search for.</param>
    /// <param name="cancellationToken">Cancels the request.</param>
    /// <returns>At most 20 matches.</returns>
    /// <exception cref="HttpRequestException">The query is <c>error</c>.</exception>
    public async Task<IReadOnlyList<Person>> SearchAsync(string query, CancellationToken cancellationToken)
    {
        Searches++;
        try
        {
            await Task.Delay(latency + (latency * Math.Max(0, 4 - query.Length)), cancellationToken);
        }
        catch (OperationCanceledException)
        {
            Canceled++;
            throw;
        }

        return query == "error"
            ? throw new HttpRequestException("The search is unavailable.")
            : [.. All().Where(person => person.Name.Contains(query, StringComparison.OrdinalIgnoreCase)).Take(20)];
    }
}
