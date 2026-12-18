using System.Runtime.CompilerServices;
using Iodine.Headless.Blazor.Store;
using Microsoft.AspNetCore.Components;

namespace Iodine.Headless.Blazor.Rendering;

// ADR 16 rule 11 skips a render when nothing the part receives changed. Blazor's own test (ChangeDetection.MayHaveChanged)
// compares only the types it knows to be immutable and counts every other object as changed, because a consumer may have
// changed it in place; the generated parameter assignment (FastParametersGenerator) and the unmatched-attribute bag follow it
// here, or an object changed in place would never reach the part's output.
/// <summary>Decides whether a parameter or an attribute that received an object again may show something else than before.</summary>
internal static class ParameterChange
{
    /// <summary>Determines whether values of a type can change in place, so that the same value can show something else.</summary>
    /// <typeparam name="T">The type of the values.</typeparam>
    /// <returns>
    /// <see langword="false"/> for <see cref="string"/> and for a value type that holds no object; otherwise,
    /// <see langword="true"/>, since an app can change the object a value type holds.
    /// </returns>
    public static bool InPlace<T>() => typeof(T) != typeof(string) && RuntimeHelpers.IsReferenceOrContainsReferences<T>();

    /// <summary>Determines whether a delegate parameter may have changed.</summary>
    /// <param name="current">The delegate the part holds.</param>
    /// <param name="next">The delegate the part receives, which is not <see langword="null"/>.</param>
    /// <returns>
    /// <see langword="false"/> when it is the same delegate and <see cref="PartRenderFragments.CanSkip"/> accepts it;
    /// otherwise <see langword="true"/>, since the delegate may read state its owner changed.
    /// </returns>
    public static bool OfDelegate(Delegate? current, Delegate next) =>
        !ReferenceEquals(current, next) || !PartRenderFragments.CanSkip(next);

    /// <summary>Determines whether a parameter whose type is a type parameter may have changed.</summary>
    /// <typeparam name="T">The parameter's type.</typeparam>
    /// <param name="current">The value the part holds.</param>
    /// <param name="next">The value the part receives.</param>
    /// <returns><see langword="true"/> when the values differ, or when <paramref name="next"/> is an object that can change in place; otherwise, <see langword="false"/>.</returns>
    public static bool OfValue<T>(T current, T next)
    {
        // Both are JIT-time constants. Without an object the comparison is the whole test; a value type that holds one counts
        // as changed, unboxed, as Blazor's own test counts it.
        if (!InPlace<T>())
        {
            return !Equality.Is(current, next);
        }

        return typeof(T).IsValueType || OfObject(current, next);
    }

    /// <summary>Determines whether an attribute value may have changed.</summary>
    /// <param name="current">The value the part holds.</param>
    /// <param name="next">The value the part receives.</param>
    /// <returns><see langword="true"/> when the values differ, or when <paramref name="next"/> is an object that can change in place; otherwise, <see langword="false"/>.</returns>
    public static bool OfObject(object? current, object? next)
    {
        if (next is null)
        {
            return current is not null;
        }

        if (next is string nextString)
        {
            return current is not string currentString || !string.Equals(currentString, nextString, StringComparison.Ordinal);
        }

        if (next is bool nextBool)
        {
            return current is not bool currentBool || currentBool != nextBool;
        }

        if (next is int nextInt)
        {
            return current is not int currentInt || currentInt != nextInt;
        }

        // The same handler: the events module calls it, the output does not depend on what it reads.
        if (next is MulticastDelegate)
        {
            return !ReferenceEquals(current, next);
        }

        return !IsImmutable(next) || !next.Equals(current);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static bool IsImmutable(object value) =>
        value is Enum or double or long or decimal or float or char or short or byte or uint or ulong or ushort or sbyte
            or Guid or DateTime or DateTimeOffset or DateOnly or TimeOnly or TimeSpan or Type or Uri or MarkupString;
}
