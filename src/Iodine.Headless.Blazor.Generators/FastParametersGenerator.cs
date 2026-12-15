using System.Collections.Immutable;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Text;

namespace Iodine.Headless.Blazor.Generators;

/// <summary>
/// Generates direct parameter assignment overrides for partial component classes derived from <c>PartBase&lt;TState&gt;</c>
/// within the library assembly, eliminating reflection and unmatched-attribute dictionary allocations at render time.
/// </summary>
[Generator(LanguageNames.CSharp)]
public sealed class FastParametersGenerator : IIncrementalGenerator
{
    private const string PartBaseMetadataName = "Iodine.Headless.Blazor.Rendering.PartBase`1";
    private const string ParameterAttributeName = "Microsoft.AspNetCore.Components.ParameterAttribute";
    private const string CascadingParameterAttributeName = "Microsoft.AspNetCore.Components.CascadingParameterAttribute";
    private const string DoesNotAffectRenderAttributeName = "Iodine.Headless.Blazor.Rendering.DoesNotAffectRenderAttribute";
    private const string EventCallbackName = "Microsoft.AspNetCore.Components.EventCallback";
    private const string EventCallbackGenericName = "Microsoft.AspNetCore.Components.EventCallback<TValue>";
    private const string ElementReferenceName = "Microsoft.AspNetCore.Components.ElementReference";
    private const string EqualityType = "global::Iodine.Headless.Blazor.Store.Equality";
    private const string ParameterChangeType = "global::Iodine.Headless.Blazor.Rendering.ParameterChange";
    private static readonly SymbolDisplayFormat s_typeFormat =
        SymbolDisplayFormat.FullyQualifiedFormat.AddMiscellaneousOptions(SymbolDisplayMiscellaneousOptions.IncludeNullableReferenceTypeModifier);

    /// <inheritdoc />
    public void Initialize(IncrementalGeneratorInitializationContext context)
    {
        IncrementalValuesProvider<FastParametersOutput> outputs = context.SyntaxProvider.CreateSyntaxProvider(
            static (node, _) => node is ClassDeclarationSyntax cls && cls.BaseList is not null && cls.Modifiers.Any(SyntaxKind.PartialKeyword),
            static (syntaxContext, cancellationToken) => Analyze(syntaxContext, cancellationToken))
            .Where(static output => output is not null)
            .Select(static (output, _) => output!);

        context.RegisterSourceOutput(outputs, static (productionContext, output) =>
        {
            productionContext.AddSource(output.HintName, SourceText.From(output.Source, Encoding.UTF8));
        });
    }

    private static FastParametersOutput? Analyze(GeneratorSyntaxContext context, CancellationToken cancellationToken)
    {
        ClassDeclarationSyntax node = (ClassDeclarationSyntax)context.Node;
        if (context.SemanticModel.GetDeclaredSymbol(node, cancellationToken) is not INamedTypeSymbol symbol)
        {
            return null;
        }

        if (symbol.IsAbstract || symbol.IsRecord || symbol.TypeKind != TypeKind.Class)
        {
            return null;
        }

        INamedTypeSymbol? partBaseDefinition = context.SemanticModel.Compilation.GetTypeByMetadataName(PartBaseMetadataName);
        if (partBaseDefinition is null || !SymbolEqualityComparer.Default.Equals(symbol.ContainingAssembly, partBaseDefinition.ContainingAssembly))
        {
            return null;
        }

        INamedTypeSymbol? partBase = FindPartBase(symbol, partBaseDefinition);
        if (partBase is null)
        {
            return null;
        }

        ImmutableArray<TypeDeclarationSyntax> containers = PartialDeclarations.Containers(node);
        if (!PartialDeclarations.AllPartial(node, containers))
        {
            return null;
        }

        List<IPropertySymbol> regularParameters = [];
        List<IPropertySymbol> cascadingParameters = [];
        HashSet<string> seen = new(StringComparer.OrdinalIgnoreCase);

        for (INamedTypeSymbol? current = symbol; current is not null && !SymbolEqualityComparer.Default.Equals(current, partBase); current = current.BaseType)
        {
            cancellationToken.ThrowIfCancellationRequested();
            foreach (IPropertySymbol property in current.GetMembers().OfType<IPropertySymbol>())
            {
                if (property.IsStatic || property.IsIndexer || property.SetMethod is null || property.IsImplicitlyDeclared)
                {
                    continue;
                }

                bool isParam = HasAttribute(property, ParameterAttributeName);
                bool isCascading = HasAttribute(property, CascadingParameterAttributeName);
                if (!isParam && !isCascading)
                {
                    continue;
                }

                // Private inherited properties cannot be assigned from a derived partial class.
                if (!SymbolEqualityComparer.Default.Equals(current, symbol) && property.DeclaredAccessibility == Accessibility.Private)
                {
                    return null;
                }

                if (!seen.Add(property.Name))
                {
                    continue;
                }

                if (isCascading)
                {
                    cascadingParameters.Add(property);
                }
                else
                {
                    regularParameters.Add(property);
                }
            }
        }

        string displayName = symbol.ToDisplayString(SymbolDisplayFormat.CSharpErrorMessageFormat);
        string body = EmitTryAssignParameters(regularParameters, cascadingParameters);
        string source = Compose(symbol, node, containers, displayName, body);
        string hintName = PartialDeclarations.HintName(displayName, ".FastParameters.g.cs");
        return new FastParametersOutput(hintName, source);
    }

    private static INamedTypeSymbol? FindPartBase(INamedTypeSymbol symbol, INamedTypeSymbol partBaseDefinition)
    {
        for (INamedTypeSymbol? current = symbol.BaseType; current is not null; current = current.BaseType)
        {
            if (SymbolEqualityComparer.Default.Equals(current.OriginalDefinition, partBaseDefinition))
            {
                return current;
            }
        }

        return null;
    }

    private static bool HasAttribute(ISymbol symbol, string metadataName)
    {
        foreach (AttributeData attribute in symbol.GetAttributes())
        {
            if (attribute.AttributeClass?.ToDisplayString() == metadataName)
            {
                return true;
            }
        }

        return false;
    }

    private static string EmitTryAssignParameters(List<IPropertySymbol> regularParameters, List<IPropertySymbol> cascadingParameters)
    {
        StringBuilder sb = new();
        sb.Append("/// <inheritdoc />\n");
        sb.Append("private protected override bool TryAssignParameters(in global::Microsoft.AspNetCore.Components.ParameterView parameters, out bool changed)\n");
        sb.Append("{\n");
        sb.Append("    changed = false;\n");
        sb.Append("    bool hasUnmatched = false;\n");
        sb.Append("    bool explicitBag = false;\n");
        sb.Append("    bool sawChildContent = false;\n");
        sb.Append("    bool fallback = false;\n");
        sb.Append("    foreach (global::Microsoft.AspNetCore.Components.ParameterValue pv in parameters)\n");
        sb.Append("    {\n");
        sb.Append("        if (pv.Cascading)\n");
        sb.Append("        {\n");
        if (cascadingParameters.Count == 0)
        {
            sb.Append("            return false;\n");
        }
        else
        {
            sb.Append("            switch (pv.Name)\n");
            sb.Append("            {\n");
            foreach (IPropertySymbol prop in cascadingParameters)
            {
                sb.Append("                case \"").Append(prop.Name).Append("\":\n");
                EmitAssignment(sb, prop, "                    ", "break;");
            }

            sb.Append("                default:\n");
            sb.Append("                    return false;\n");
            sb.Append("            }\n");
            sb.Append("            continue;\n");
        }

        sb.Append("        }\n\n");
        sb.Append("        string name = pv.Name;\n");

        if (regularParameters.Count > 0)
        {
            sb.Append("        switch (name.Length)\n");
            sb.Append("        {\n");
            foreach (IPropertySymbol prop in regularParameters)
            {
                sb.Append("            case ").Append(prop.Name.Length)
                    .Append(" when global::System.String.Equals(name, \"").Append(prop.Name)
                    .Append("\", global::System.StringComparison.OrdinalIgnoreCase):\n");
                EmitAssignment(sb, prop, "                ", "continue;");
            }

            sb.Append("        }\n\n");
        }

        sb.Append("        if (TryAssignBaseParameter(name, pv.Value, ref changed, ref explicitBag, ref sawChildContent, ref fallback))\n");
        sb.Append("        {\n");
        sb.Append("            if (fallback)\n");
        sb.Append("            {\n");
        sb.Append("                return false;\n");
        sb.Append("            }\n\n");
        sb.Append("            continue;\n");
        sb.Append("        }\n\n");
        sb.Append("        CaptureUnmatchedAttribute(name, pv.Value, ref hasUnmatched);\n");
        sb.Append("    }\n\n");
        sb.Append("    return FinishParameterPass(hasUnmatched, explicitBag, sawChildContent, ref changed);\n");
        sb.Append("}\n");
        return sb.ToString();
    }

    private static void EmitAssignment(StringBuilder sb, IPropertySymbol prop, string indent, string doneStatement)
    {
        ITypeSymbol type = prop.Type;
        string target = "this." + Identifier(prop.Name);
        string varName = "next_" + prop.Name;
        bool marksChanged = !HasAttribute(prop, DoesNotAffectRenderAttributeName);

        if (type is ITypeParameterSymbol)
        {
            string typeName = type.ToDisplayString(SymbolDisplayFormat.FullyQualifiedFormat);
            sb.Append(indent).Append("if (pv.Value is null)\n");
            sb.Append(indent).Append("{\n");
            sb.Append(indent).Append("    if (default(").Append(typeName).Append(") is not null)\n");
            sb.Append(indent).Append("    {\n");
            sb.Append(indent).Append("        return false;\n");
            sb.Append(indent).Append("    }\n");
            if (marksChanged)
            {
                sb.Append(indent).Append("    if (!").Append(EqualityType).Append(".Is(").Append(target).Append(", default(").Append(typeName).Append(")!))\n");
                sb.Append(indent).Append("    {\n");
                sb.Append(indent).Append("        changed = true;\n");
                sb.Append(indent).Append("        ").Append(target).Append(" = default!;\n");
                sb.Append(indent).Append("    }\n");
            }
            else
            {
                sb.Append(indent).Append("    ").Append(target).Append(" = default!;\n");
            }

            sb.Append(indent).Append("    ").Append(doneStatement).Append('\n');
            sb.Append(indent).Append("}\n");
            sb.Append(indent).Append("if (pv.Value is ").Append(typeName).Append(' ').Append(varName).Append(")\n");
            sb.Append(indent).Append("{\n");
            if (marksChanged)
            {
                sb.Append(indent).Append("    if (").Append(ParameterChangeType).Append(".OfValue(").Append(target).Append(", ").Append(varName).Append("))\n");
                sb.Append(indent).Append("    {\n");
                sb.Append(indent).Append("        changed = true;\n");
                sb.Append(indent).Append("        ").Append(target).Append(" = ").Append(varName).Append(";\n");
                sb.Append(indent).Append("    }\n");
            }
            else
            {
                sb.Append(indent).Append("    ").Append(target).Append(" = ").Append(varName).Append(";\n");
            }

            sb.Append(indent).Append("    ").Append(doneStatement).Append('\n');
            sb.Append(indent).Append("}\n");
            sb.Append(indent).Append("return false;\n");
            return;
        }

        if (!type.IsValueType)
        {
            string patternType = type.WithNullableAnnotation(NullableAnnotation.NotAnnotated).ToDisplayString(s_typeFormat);
            sb.Append(indent).Append("if (pv.Value is null)\n");
            sb.Append(indent).Append("{\n");
            if (marksChanged)
            {
                sb.Append(indent).Append("    if (").Append(target).Append(" is not null)\n");
                sb.Append(indent).Append("    {\n");
                sb.Append(indent).Append("        changed = true;\n");
                sb.Append(indent).Append("        ").Append(target).Append(" = null!;\n");
                sb.Append(indent).Append("    }\n");
            }
            else
            {
                sb.Append(indent).Append("    ").Append(target).Append(" = null!;\n");
            }

            sb.Append(indent).Append("    ").Append(doneStatement).Append('\n');
            sb.Append(indent).Append("}\n");
            sb.Append(indent).Append("if (pv.Value is ").Append(patternType).Append(' ').Append(varName).Append(")\n");
            sb.Append(indent).Append("{\n");
            if (marksChanged)
            {
                string? mayHaveChanged = ReferenceChange(prop, target, varName);
                if (mayHaveChanged is null)
                {
                    sb.Append(indent).Append("    changed = true;\n");
                    sb.Append(indent).Append("    ").Append(target).Append(" = ").Append(varName).Append(";\n");
                }
                else
                {
                    sb.Append(indent).Append("    if (").Append(mayHaveChanged).Append(")\n");
                    sb.Append(indent).Append("    {\n");
                    sb.Append(indent).Append("        changed = true;\n");
                    sb.Append(indent).Append("        ").Append(target).Append(" = ").Append(varName).Append(";\n");
                    sb.Append(indent).Append("    }\n");
                }
            }
            else
            {
                sb.Append(indent).Append("    ").Append(target).Append(" = ").Append(varName).Append(";\n");
            }

            sb.Append(indent).Append("    ").Append(doneStatement).Append('\n');
            sb.Append(indent).Append("}\n");
            sb.Append(indent).Append("return false;\n");
            return;
        }

        if (type is INamedTypeSymbol { OriginalDefinition.SpecialType: SpecialType.System_Nullable_T } nullable)
        {
            ITypeSymbol underlying = nullable.TypeArguments[0];
            string underlyingName = underlying.ToDisplayString(s_typeFormat);
            sb.Append(indent).Append("if (pv.Value is null)\n");
            sb.Append(indent).Append("{\n");
            if (marksChanged)
            {
                sb.Append(indent).Append("    if (").Append(target).Append(".HasValue)\n");
                sb.Append(indent).Append("    {\n");
                sb.Append(indent).Append("        changed = true;\n");
                sb.Append(indent).Append("        ").Append(target).Append(" = null;\n");
                sb.Append(indent).Append("    }\n");
            }
            else
            {
                sb.Append(indent).Append("    ").Append(target).Append(" = null;\n");
            }

            sb.Append(indent).Append("    ").Append(doneStatement).Append('\n');
            sb.Append(indent).Append("}\n");
            sb.Append(indent).Append("if (pv.Value is ").Append(underlyingName).Append(' ').Append(varName).Append(")\n");
            sb.Append(indent).Append("{\n");
            if (!marksChanged)
            {
                sb.Append(indent).Append("    ").Append(target).Append(" = ").Append(varName).Append(";\n");
            }
            else
            {
                string? valEq = ValueComparison(underlying, target + ".GetValueOrDefault()", varName);
                if (valEq is not null)
                {
                    sb.Append(indent).Append("    if (!").Append(target).Append(".HasValue || !(").Append(valEq).Append("))\n");
                    sb.Append(indent).Append("    {\n");
                    sb.Append(indent).Append("        changed = true;\n");
                    sb.Append(indent).Append("        ").Append(target).Append(" = ").Append(varName).Append(";\n");
                    sb.Append(indent).Append("    }\n");
                }
                else
                {
                    sb.Append(indent).Append("    changed = true;\n");
                    sb.Append(indent).Append("    ").Append(target).Append(" = ").Append(varName).Append(";\n");
                }
            }

            sb.Append(indent).Append("    ").Append(doneStatement).Append('\n');
            sb.Append(indent).Append("}\n");
            sb.Append(indent).Append("return false;\n");
            return;
        }

        // Non-nullable value type.
        string structName = type.ToDisplayString(s_typeFormat);
        sb.Append(indent).Append("if (pv.Value is ").Append(structName).Append(' ').Append(varName).Append(")\n");
        sb.Append(indent).Append("{\n");
        if (!marksChanged)
        {
            sb.Append(indent).Append("    ").Append(target).Append(" = ").Append(varName).Append(";\n");
        }
        else if (IsEventCallback(type))
        {
            sb.Append(indent).Append("    if (").Append(target).Append(".HasDelegate || ").Append(varName).Append(".HasDelegate)\n");
            sb.Append(indent).Append("    {\n");
            sb.Append(indent).Append("        changed = true;\n");
            sb.Append(indent).Append("    }\n");
            sb.Append(indent).Append("    ").Append(target).Append(" = ").Append(varName).Append(";\n");
        }
        else
        {
            string? valEq = ValueComparison(type, target, varName);
            if (valEq is not null)
            {
                sb.Append(indent).Append("    if (!(").Append(valEq).Append("))\n");
                sb.Append(indent).Append("    {\n");
                sb.Append(indent).Append("        changed = true;\n");
                sb.Append(indent).Append("        ").Append(target).Append(" = ").Append(varName).Append(";\n");
                sb.Append(indent).Append("    }\n");
            }
            else
            {
                sb.Append(indent).Append("    changed = true;\n");
                sb.Append(indent).Append("    ").Append(target).Append(" = ").Append(varName).Append(";\n");
            }
        }

        sb.Append(indent).Append("    ").Append(doneStatement).Append('\n');
        sb.Append(indent).Append("}\n");
        sb.Append(indent).Append("return false;\n");
    }

    // Blazor's change detection: an object of a type that can change in place counts as changed every time it is passed
    // (null below), a delegate unless it captures nothing. The library's own types (handles and records, which notify or do not
    // change), expressions and cascaded contexts compare by reference.
    private static string? ReferenceChange(IPropertySymbol prop, string current, string next)
    {
        ITypeSymbol type = prop.Type;
        if (type.SpecialType == SpecialType.System_String)
        {
            return "!global::System.String.Equals(" + current + ", " + next + ", global::System.StringComparison.Ordinal)";
        }

        if (HasAttribute(prop, CascadingParameterAttributeName)
            || SymbolEqualityComparer.Default.Equals(type.ContainingAssembly, prop.ContainingAssembly)
            || type.ContainingNamespace?.ToDisplayString() == "System.Linq.Expressions")
        {
            return "!global::System.Object.ReferenceEquals(" + current + ", " + next + ")";
        }

        return type.TypeKind == TypeKind.Delegate ? ParameterChangeType + ".OfDelegate(" + current + ", " + next + ")" : null;
    }

    private static bool IsEventCallback(ITypeSymbol type)
    {
        if (type is not INamedTypeSymbol named)
        {
            return false;
        }

        string display = named.OriginalDefinition.ToDisplayString();
        return display == EventCallbackName || display == EventCallbackGenericName;
    }

    private static string? ValueComparison(ITypeSymbol type, string left, string right)
    {
        if (IsFloatingPoint(type))
        {
            return SameFloatingPoint(type, left, right);
        }

        if (type.ToDisplayString() == ElementReferenceName)
        {
            return "(global::System.String.Equals(" + left + ".Id, " + right + ".Id, global::System.StringComparison.Ordinal) && global::System.Object.ReferenceEquals(" + left + ".Context, " + right + ".Context))";
        }

        if (HasEqualityOperator(type))
        {
            return left + " == " + right;
        }

        return IsEquatable(type) ? left + ".Equals(" + right + ")" : null;
    }

    private static bool IsFloatingPoint(ITypeSymbol type) =>
        type.SpecialType is SpecialType.System_Double or SpecialType.System_Single || type.ToDisplayString() == "System.Half";

    private static string SameFloatingPoint(ITypeSymbol type, string left, string right)
    {
        (string Bits, string IsNaN) f = type.SpecialType switch
        {
            SpecialType.System_Double => ("global::System.BitConverter.DoubleToInt64Bits", "double.IsNaN"),
            SpecialType.System_Single => ("global::System.BitConverter.SingleToInt32Bits", "float.IsNaN"),
            _ => ("global::System.BitConverter.HalfToInt16Bits", "global::System.Half.IsNaN"),
        };
        return "(" + f.Bits + "(" + left + ") == " + f.Bits + "(" + right + ") || (" + f.IsNaN + "(" + left + ") && " + f.IsNaN + "(" + right + ")))";
    }

    private static bool HasEqualityOperator(ITypeSymbol type)
    {
        if (type.TypeKind == TypeKind.Enum)
        {
            return true;
        }

        switch (type.SpecialType)
        {
            case SpecialType.System_Boolean:
            case SpecialType.System_Char:
            case SpecialType.System_SByte:
            case SpecialType.System_Byte:
            case SpecialType.System_Int16:
            case SpecialType.System_UInt16:
            case SpecialType.System_Int32:
            case SpecialType.System_UInt32:
            case SpecialType.System_Int64:
            case SpecialType.System_UInt64:
            case SpecialType.System_Decimal:
            case SpecialType.System_IntPtr:
            case SpecialType.System_UIntPtr:
                return true;
        }

        foreach (ISymbol member in type.GetMembers("op_Equality"))
        {
            if (member is IMethodSymbol { MethodKind: MethodKind.UserDefinedOperator, Parameters.Length: 2 } method
                && SymbolEqualityComparer.Default.Equals(method.Parameters[0].Type, type)
                && SymbolEqualityComparer.Default.Equals(method.Parameters[1].Type, type))
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsEquatable(ITypeSymbol type)
    {
        foreach (INamedTypeSymbol implemented in type.AllInterfaces)
        {
            if (implemented.OriginalDefinition.ToDisplayString() == "System.IEquatable<T>"
                && SymbolEqualityComparer.Default.Equals(WithoutElementNames(implemented.TypeArguments[0]), WithoutElementNames(type)))
            {
                return true;
            }
        }

        return false;
    }

    private static ITypeSymbol WithoutElementNames(ITypeSymbol type) =>
        type is INamedTypeSymbol { IsTupleType: true, TupleUnderlyingType: { } underlying } ? underlying : type;

    private static string Identifier(string name) =>
        SyntaxFacts.GetKeywordKind(name) != SyntaxKind.None ? "@" + name : name;

    private static string Compose(INamedTypeSymbol symbol, ClassDeclarationSyntax node, ImmutableArray<TypeDeclarationSyntax> containers, string displayName, string members)
    {
        StringBuilder source = new();
        source.Append("// <auto-generated/>\n");
        source.Append("// Direct parameter assignment for ").Append(displayName).Append(", emitted by Iodine.Headless.Blazor.Generators.\n");
        source.Append("#nullable enable\n");
        // A deprecated parameter is still assigned.
        source.Append("#pragma warning disable CS0612, CS0618\n\n");
        string indent = PartialDeclarations.OpenContainers(source, symbol, containers);
        source.Append(indent).Append("partial class ").Append(node.Identifier.ValueText).Append(node.TypeParameterList?.ToString() ?? string.Empty).Append('\n');
        source.Append(indent).Append("{\n");
        source.Append(PartialDeclarations.Indent(members, indent + "    "));
        source.Append(indent).Append("}\n");
        PartialDeclarations.CloseContainers(source, containers);
        return source.ToString();
    }

    private sealed record FastParametersOutput(string HintName, string Source);
}
