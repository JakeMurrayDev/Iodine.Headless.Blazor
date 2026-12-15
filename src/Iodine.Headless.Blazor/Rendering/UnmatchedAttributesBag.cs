using System.Collections;

namespace Iodine.Headless.Blazor.Rendering;

/// <summary>
/// A reusable, per-instance unmatched attribute bag that implements <see cref="IReadOnlyDictionary{TKey, TValue}"/>
/// without allocating a new <see cref="Dictionary{TKey, TValue}"/> or boxing enumerators on steady-state renders.
/// </summary>
internal sealed class UnmatchedAttributesBag : IReadOnlyDictionary<string, object>
{
    private const int InitialCapacity = 4;

    private KeyValuePair<string, object>[] entries = new KeyValuePair<string, object>[InitialCapacity];
    private int count;
    private int previousCount;
    private bool changed;

    /// <inheritdoc />
    public int Count => count;

    /// <inheritdoc />
    public IEnumerable<string> Keys
    {
        get
        {
            string[] keys = new string[count];
            for (int i = 0; i < count; i++)
            {
                keys[i] = entries[i].Key;
            }

            return keys;
        }
    }

    /// <inheritdoc />
    public IEnumerable<object> Values
    {
        get
        {
            object[] values = new object[count];
            for (int i = 0; i < count; i++)
            {
                values[i] = entries[i].Value;
            }

            return values;
        }
    }

    /// <summary>Gets a zero-allocation span over the captured entries.</summary>
    public ReadOnlySpan<KeyValuePair<string, object>> Span => entries.AsSpan(0, count);

    /// <inheritdoc />
    public object this[string key] => TryGetValue(key, out object? value) ? value : throw new KeyNotFoundException($"The given key '{key}' was not present in the dictionary.");

    /// <summary>Begins a parameter-capture pass, preserving the previous entries for in-place change comparison.</summary>
    public void BeginCapture()
    {
        previousCount = count;
        count = 0;
        changed = false;
    }

    /// <summary>Captures one unmatched attribute entry and updates change detection.</summary>
    /// <param name="name">The attribute name.</param>
    /// <param name="value">The attribute value.</param>
    public void Capture(string name, object value)
    {
        // Fast path: Blazor emits unmatched attributes in deterministic source order, so the same slot usually matches.
        int index = count;
        if (!changed && index < previousCount)
        {
            ref KeyValuePair<string, object> prev = ref entries[index];
            if ((ReferenceEquals(prev.Key, name) || string.Equals(prev.Key, name, StringComparison.Ordinal)) && !ParameterChange.OfObject(prev.Value, value))
            {
                count = index + 1;
                return;
            }

            changed = true;
        }
        else if (index >= previousCount)
        {
            changed = true;
        }

        // Preserve dictionary overwrite semantics if a consumer supplies duplicate keys ignoring case.
        int nameLength = name.Length;
        for (int i = 0; i < count; i++)
        {
            string existing = entries[i].Key;
            if (existing.Length == nameLength && string.Equals(existing, name, StringComparison.OrdinalIgnoreCase))
            {
                entries[i] = new KeyValuePair<string, object>(name, value);
                changed = true;
                return;
            }
        }

        if (count == entries.Length)
        {
            Array.Resize(ref entries, entries.Length * 2);
        }

        entries[count++] = new KeyValuePair<string, object>(name, value);
    }

    /// <summary>Finishes a capture pass, clears trailing stale references, and reports whether any attribute changed.</summary>
    /// <returns><see langword="true"/> if the captured set differs from the previous pass; otherwise, <see langword="false"/>.</returns>
    public bool EndCapture()
    {
        if (count < previousCount)
        {
            Array.Clear(entries, count, previousCount - count);
            changed = true;
        }

        return changed;
    }

    /// <summary>Clears all entries and returns whether the bag previously held any entries.</summary>
    /// <returns><see langword="true"/> if the bag was non-empty; otherwise, <see langword="false"/>.</returns>
    public bool ClearAndCheckChanged()
    {
        if (count == 0)
        {
            return false;
        }

        Array.Clear(entries, 0, count);
        count = 0;
        previousCount = 0;
        changed = false;
        return true;
    }

    /// <inheritdoc />
    public bool ContainsKey(string key) => TryGetValue(key, out _);

    /// <inheritdoc />
    public bool TryGetValue(string key, out object value)
    {
        KeyValuePair<string, object>[] items = entries;
        int len = key.Length;
        for (int i = 0; i < count; i++)
        {
            string candidate = items[i].Key;
            if (ReferenceEquals(candidate, key) || (candidate.Length == len && string.Equals(candidate, key, StringComparison.OrdinalIgnoreCase)))
            {
                value = items[i].Value;
                return true;
            }
        }

        value = null!;
        return false;
    }

    /// <summary>Returns a zero-allocation struct enumerator.</summary>
    /// <returns>An enumerator over the captured entries.</returns>
    public Enumerator GetEnumerator() => new(this);

    // IOD2005: the interface contract returns the enumerator as an interface; hot-path callers iterate Span directly.
#pragma warning disable IOD2005
    /// <inheritdoc />
    IEnumerator<KeyValuePair<string, object>> IEnumerable<KeyValuePair<string, object>>.GetEnumerator() => GetEnumerator();

    /// <inheritdoc />
    IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();
#pragma warning restore IOD2005

    /// <summary>Enumerates the entries of an <see cref="UnmatchedAttributesBag"/> without allocating.</summary>
    public struct Enumerator : IEnumerator<KeyValuePair<string, object>>
    {
        private readonly UnmatchedAttributesBag bag;
        private int index;

        internal Enumerator(UnmatchedAttributesBag bag)
        {
            this.bag = bag;
            index = -1;
        }

        /// <inheritdoc />
        public readonly KeyValuePair<string, object> Current => bag.entries[index];

#pragma warning disable IOD2005
        /// <inheritdoc />
        readonly object IEnumerator.Current => Current;
#pragma warning restore IOD2005

        /// <inheritdoc />
        public readonly void Dispose()
        {
        }

        /// <inheritdoc />
        public bool MoveNext() => ++index < bag.count;

        /// <inheritdoc />
        public void Reset() => index = -1;
    }
}
