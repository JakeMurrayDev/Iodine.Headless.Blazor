namespace Iodine.Headless.Blazor.Tests.Components;

/// <summary>
/// The collection of the classes that redirect the process's standard output or error, run with parallelization disabled:
/// after the parallel collections, one class at a time, since the console is process-wide.
/// </summary>
[CollectionDefinition(Name, DisableParallelization = true)]
public sealed class ConsoleOutputCollection
{
    /// <summary>The collection's name, which each class names in its <c>[Collection]</c> attribute.</summary>
    public const string Name = "ConsoleOutput";
}
