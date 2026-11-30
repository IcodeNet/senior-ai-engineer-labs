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

    public static IndexDefinition NorthbankIndex(int dimensions) =>
        // TODO: name IndexName; fields id (key), title, chunk, sourceUri, status, effectiveDate, expiryDate with all five attributes set,
        // and contentVector (searchable, not retrievable, the given dimensions, profile "northbank-vector-profile"); an hnsw algorithm and that profile.
        throw new NotImplementedException("Not implemented: NorthbankIndex");

    /// <summary>A stable, URL-safe key per chunk: base64url of "&lt;sourceUri&gt;#&lt;chunkIndex&gt;". Keys may use letters, digits, '-', '_' and '='.</summary>
    public static string DocumentKey(string sourceUri, int chunkIndex) =>
        // TODO: reject an empty sourceUri (ArgumentException) and a negative chunkIndex (ArgumentOutOfRangeException); base64url the UTF-8 bytes; reject keys over 1024 characters.
        throw new NotImplementedException("Not implemented: DocumentKey");

    public static IReadOnlyList<SearchDocument> ToSearchDocuments(FaqSource source) =>
        // TODO: reject an unknown status, no chunks, a date that isn't a real YYYY-MM-DD and an expiry before the effective date (ArgumentException);
        // one document per chunk with DocumentKey(sourceUri, i), the lower-case status and midnight UTC DateTimeOffset values.
        throw new NotImplementedException("Not implemented: ToSearchDocuments");

    public static IReadOnlyList<Finding> ReviewGovernance(IndexDefinition definition) =>
        // TODO: Schema.ValidateIndex problems as "schema" findings, then each rule listed on Finding for the Northbank fields.
        throw new NotImplementedException("Not implemented: ReviewGovernance");
}
