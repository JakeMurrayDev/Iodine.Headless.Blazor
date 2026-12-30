namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// The collection of the class that renders many circuits at once, run with parallelization disabled: its synchronous
/// renders fill the thread pool, which the dispatchers of the tests beside it wait for.
/// </summary>
[CollectionDefinition(Name, DisableParallelization = true)]
public sealed class SharedRenderStateCollection
{
    /// <summary>The collection's name, which the class names in its <c>[Collection]</c> attribute.</summary>
    public const string Name = "SharedRenderState";
}
