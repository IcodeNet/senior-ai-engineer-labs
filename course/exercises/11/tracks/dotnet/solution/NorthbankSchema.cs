using System.Globalization;
using System.Text;
using System.Text.Json.Serialization;

namespace Northbank.Course;

public enum FaqStatus { Draft, Approved, Retired }

/// <summary>One FAQ answer as the content team publishes it, already split into chunks (chunking is Module 4).</summary>
/// <param name="EffectiveDate">YYYY-MM-DD, as the content team writes it.</param>
/// <param name="ExpiryDate">YYYY-MM-DD, or null when the answer has no end date.</param>
public sealed record FaqSource(string SourceUri, string Title, IReadOnlyList<string> Chunks, FaqStatus Status, string EffectiveDate, string? ExpiryDate = null);

/// <summary>One document in an index batch. Serialized with web defaults, the property names match the Northbank fields.</summary>
public sealed record SearchDocument(
    string Id,
    string Title,
    string Chunk,
    string SourceUri,
    string Status,
    DateTimeOffset EffectiveDate,
    DateTimeOffset? ExpiryDate)
{
    [JsonPropertyName("@search.action")]
    [JsonPropertyOrder(-1)]
    public string SearchAction { get; init; } = "mergeOrUpload";
}

/// <param name="Rule">missing-field, governance-filterable, governance-type, chunk-too-long-to-filter, citation-retrievable, explicit-attributes or schema.</param>
public sealed record Finding(string Field, string Rule, string Message);

public static class NorthbankSchema
{
    public const string IndexName = "northbank-faq-v1";

    public static IndexDefinition NorthbankIndex(int dimensions)
    {
        static Field Plain(string name, string type, bool searchable, bool filterable, bool sortable, bool facetable) =>
            new(name, type) { Searchable = searchable, Filterable = filterable, Retrievable = true, Sortable = sortable, Facetable = facetable };
        return new(IndexName,
        [
            Plain("id", EdmTypes.String, false, true, false, false) with { Key = true },
            Plain("title", EdmTypes.String, true, false, false, false),
            Plain("chunk", EdmTypes.String, true, false, false, false),
            Plain("sourceUri", EdmTypes.String, false, true, false, false),
            Plain("status", EdmTypes.String, false, true, false, true),
            Plain("effectiveDate", EdmTypes.DateTimeOffset, false, true, true, false),
            Plain("expiryDate", EdmTypes.DateTimeOffset, false, true, true, false),
            new("contentVector", EdmTypes.SingleCollection) { Searchable = true, Retrievable = false, Dimensions = dimensions, VectorSearchProfile = "northbank-vector-profile" },
        ])
        {
            Description = "Northbank Support FAQ chunks. Only status 'approved' and in-date chunks may be sent to a model.",
            VectorSearch = new([new("northbank-hnsw", "hnsw")], [new("northbank-vector-profile", "northbank-hnsw")]),
        };
    }

    /// <summary>A stable, URL-safe key per chunk: base64url of "&lt;sourceUri&gt;#&lt;chunkIndex&gt;". Keys may use letters, digits, '-', '_' and '='.</summary>
    public static string DocumentKey(string sourceUri, int chunkIndex)
    {
        if (string.IsNullOrEmpty(sourceUri)) throw new ArgumentException("sourceUri is required", nameof(sourceUri));
        if (chunkIndex < 0) throw new ArgumentOutOfRangeException(nameof(chunkIndex), "chunkIndex must be a non-negative integer");
        var key = Convert.ToBase64String(Encoding.UTF8.GetBytes($"{sourceUri}#{chunkIndex}")).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        if (key.Length > 1024) throw new ArgumentException("document key longer than 1024 characters", nameof(sourceUri));
        return key;
    }

    private static DateTimeOffset IsoDate(string value, string label) =>
        DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)
            ? new DateTimeOffset(date.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero)
            : throw new ArgumentException($"{label} must be a real YYYY-MM-DD date: {value}");

    public static IReadOnlyList<SearchDocument> ToSearchDocuments(FaqSource source)
    {
        if (!Enum.IsDefined(source.Status)) throw new ArgumentException($"unknown status: {source.Status}");
        if (source.Chunks.Count == 0) throw new ArgumentException("a source needs at least one chunk");
        var effectiveDate = IsoDate(source.EffectiveDate, "effectiveDate");
        DateTimeOffset? expiryDate = source.ExpiryDate is null ? null : IsoDate(source.ExpiryDate, "expiryDate");
        if (expiryDate < effectiveDate) throw new ArgumentException("expiryDate is before effectiveDate");
        var status = source.Status.ToString().ToLowerInvariant();
        return source.Chunks
            .Select((chunk, i) => new SearchDocument(DocumentKey(source.SourceUri, i), source.Title, chunk, source.SourceUri, status, effectiveDate, expiryDate))
            .ToList();
    }

    public static IReadOnlyList<Finding> ReviewGovernance(IndexDefinition definition)
    {
        var findings = Schema.ValidateIndex(definition)
            .Select(p => new Finding(p.Path.StartsWith("fields.", StringComparison.Ordinal) ? p.Path["fields.".Length..] : p.Path, "schema", $"{p.Rule}: {p.Message}"))
            .ToList();
        Field? Get(string name) => definition.Fields.FirstOrDefault(f => f.Name == name);

        foreach (var name in new[] { "id", "title", "chunk", "sourceUri", "status", "effectiveDate", "expiryDate", "contentVector" })
            if (Get(name) is null) findings.Add(new(name, "missing-field", $"the Northbank schema needs {name}"));
        foreach (var (name, type) in new[] { ("status", EdmTypes.String), ("effectiveDate", EdmTypes.DateTimeOffset), ("expiryDate", EdmTypes.DateTimeOffset) })
        {
            if (Get(name) is not { } f) continue;
            if (f.Type != type) findings.Add(new(name, "governance-type", $"{name} must be {type}"));
            if (f.Filterable != true) findings.Add(new(name, "governance-filterable", $"{name} must be explicitly filterable so the server can enforce it"));
        }
        if (Get("chunk") is { } chunk && (chunk.Filterable != false || chunk.Sortable != false || chunk.Facetable != false))
            findings.Add(new("chunk", "chunk-too-long-to-filter", "chunk text can exceed 32 KB: set filterable, sortable and facetable to false"));
        if (Get("sourceUri") is { } source && source.Retrievable != true)
            findings.Add(new("sourceUri", "citation-retrievable", "sourceUri must be retrievable or answers cannot cite it"));
        foreach (var f in definition.Fields)
            if (!Schema.IsVector(f.Type) && new[] { f.Searchable, f.Filterable, f.Retrievable, f.Sortable, f.Facetable }.Any(a => a is null))
                findings.Add(new(f.Name, "explicit-attributes", "set all five attributes explicitly; REST and SDK defaults differ"));
        return findings;
    }
}
