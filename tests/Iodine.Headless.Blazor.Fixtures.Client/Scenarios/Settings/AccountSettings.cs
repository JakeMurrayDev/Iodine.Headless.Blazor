using System.ComponentModel.DataAnnotations;

namespace Iodine.Headless.Blazor.Fixtures.Client.ScenarioFixtures;

/// <summary>The account settings screen's model: one editable copy of what the server holds.</summary>
public sealed record AccountSettings
{
    /// <summary>Gets or sets the name shown to other people.</summary>
    [Required(ErrorMessage = "Enter a display name.")]
    [MinLength(3, ErrorMessage = "Use at least 3 characters.")]
    public string? DisplayName { get; set; }

    /// <summary>Gets or sets the address notifications go to.</summary>
    [Required(ErrorMessage = "Enter an email address.")]
    [EmailAddress(ErrorMessage = "That is not an email address.")]
    public string? Email { get; set; }

    /// <summary>Gets or sets the time zone's id.</summary>
    [Required(ErrorMessage = "Choose a time zone.")]
    public string? TimeZone { get; set; }

    /// <summary>Gets or sets the theme.</summary>
    [RegularExpression("system|light", ErrorMessage = "Dark is not available on your plan.")]
    public string Theme { get; set; } = "system";

    /// <summary>Gets or sets a value indicating whether the weekly digest is sent.</summary>
    public bool WeeklyDigest { get; set; }

    /// <summary>Gets or sets a value indicating whether the terms are accepted.</summary>
    [Range(typeof(bool), "true", "true", ErrorMessage = "Accept the terms to continue.")]
    public bool AcceptTerms { get; set; }

    /// <summary>Gets or sets how long a session lasts, in minutes.</summary>
    [Required(ErrorMessage = "Enter a session length.")]
    [Range(5, 240, ErrorMessage = "Choose between 5 and 240 minutes.")]
    public double? SessionMinutes { get; set; } = 30;
}

/// <summary>What the server answered to a save.</summary>
/// <param name="Saved">Whether the settings were stored.</param>
/// <param name="Errors">The messages by field name, when it refused them.</param>
public sealed record SaveResult(bool Saved, IReadOnlyDictionary<string, string> Errors);

/// <summary>
/// The account settings API: it answers after a delay, refuses a name that is taken, and fails for an unreachable one.
/// </summary>
public sealed class SettingsApi(int latency)
{
    /// <summary>Gets the number of saves the server received.</summary>
    public int Saves { get; private set; }

    /// <summary>Gets the settings the server holds.</summary>
    public AccountSettings Stored { get; private set; } = new()
    {
        DisplayName = "Ada Lovelace",
        Email = "ada@example.com",
        TimeZone = "utc",
        AcceptTerms = true,
    };

    /// <summary>Stores the settings.</summary>
    /// <param name="settings">The settings.</param>
    /// <returns>The server's answer.</returns>
    /// <exception cref="HttpRequestException">The server cannot be reached.</exception>
    public async Task<SaveResult> SaveAsync(AccountSettings settings)
    {
        Saves++;
        await Task.Delay(latency);
        if (settings.DisplayName == "offline")
        {
            throw new HttpRequestException("The server cannot be reached.");
        }

        Dictionary<string, string> errors = [];
        if (settings.DisplayName == "taken")
        {
            errors["displayName"] = "That name is taken.";
        }

        if (settings.Email == "blocked@example.com")
        {
            errors["email"] = "That address is blocked.";
        }

        if (errors.Count > 0)
        {
            return new SaveResult(false, errors);
        }

        Stored = settings with { };
        return new SaveResult(true, errors);
    }
}
