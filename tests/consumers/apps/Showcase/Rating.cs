using Iodine.Headless.Blazor.Rendering;

namespace Showcase;

public enum RatingLevel
{
    None,
    NotBad,
}

/// <summary>A consumer's own state record: the generator in the package writes its data-* projection.</summary>
[PartState]
public sealed partial record RatingState(bool Rated, RatingLevel Level, int Stars);
