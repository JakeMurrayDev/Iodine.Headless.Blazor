using System.Collections.Immutable;
using Iodine.Headless.Blazor.Generators;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.Testing;

namespace Iodine.Headless.Blazor.Tests.Generators;

/// <summary>
/// A deprecated parameter is still assigned, so the generated code uses a member marked <c>[Obsolete]</c>. The library builds
/// with warnings as errors: without the suppression, no parameter could be deprecated.
/// </summary>
public sealed class ObsoleteParameterTests
{
    [Fact]
    public async Task A_deprecated_parameter_is_assigned_without_a_warning()
    {
        // The generator runs on the parts of the assembly that declares PartBase, hence one here. The override it writes does
        // not compile against this one, which does not matter: only the two obsolete warnings are looked for.
        const string source = """
            using System;
            using Microsoft.AspNetCore.Components;

            namespace Iodine.Headless.Blazor.Rendering
            {
                public abstract class PartBase<TState> : ComponentBase
                {
                }
            }

            namespace Probe
            {
                public sealed partial class Part : Iodine.Headless.Blazor.Rendering.PartBase<object>
                {
                    [Parameter]
                    [Obsolete]
                    public double Step { get; set; }

                    [Parameter]
                    [Obsolete("Use Step.")]
                    public EventCallback<double> StepChanged { get; set; }
                }
            }
            """;

        CancellationToken cancellationToken = TestContext.Current.CancellationToken;
        ImmutableArray<MetadataReference> references = await ReferenceAssemblies.Net.Net100
            .AddPackages([new PackageIdentity("Microsoft.AspNetCore.Components", "10.0.0")])
            .ResolveAsync(LanguageNames.CSharp, cancellationToken);
        CSharpCompilation compilation = CSharpCompilation.Create(
            "Probe",
            [CSharpSyntaxTree.ParseText(source, cancellationToken: cancellationToken)],
            references,
            new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary));

        CSharpGeneratorDriver.Create(new FastParametersGenerator()).RunGeneratorsAndUpdateCompilation(compilation, out Compilation output, out _, cancellationToken);

        Assert.Contains("this.StepChanged = ", output.SyntaxTrees.Last().ToString(), StringComparison.Ordinal);
        Assert.Empty(output.GetDiagnostics(cancellationToken).Where(diagnostic => diagnostic.Id is "CS0612" or "CS0618"));
    }
}
