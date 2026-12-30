using Iodine.Headless.Blazor.Rendering;

namespace ConsumerApp.Consumer;

/// <summary>A consumer's state record: the generator writes its projection, the property in the body included.</summary>
[PartState]
public sealed partial record Badge(bool Active, int Count)
{
    public static readonly StateAttributesMapping<Badge> Mapping = new StateAttributesMapping<Badge>()
        .Map<int>(nameof(Count), count => [new StateDataAttribute("data-count", count > 1 ? "many" : "one")]);

    public string? Tone { get; init; }
}
