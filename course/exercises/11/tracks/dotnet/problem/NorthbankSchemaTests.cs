using System.Text;
using System.Text.Json;
using Northbank.Course;
using Xunit;

namespace Northbank.Course.Tests;

public class NorthbankSchemaTests
{
    private static readonly FaqSource Source = new(
        "https://support.northbank.example/faq/overdraft-fees",
        "Overdraft fees",
        ["Arranged overdrafts cost 39.9% EAR.", "There is no fee for an unarranged overdraft."],
        FaqStatus.Approved,
        "2026-02-01",
        "2026-12-31");

    private static Field ByName(IndexDefinition definition, string name) => definition.Fields.Single(f => f.Name == name);

    private static IEnumerable<string> Findings(IndexDefinition definition) => NorthbankSchema.ReviewGovernance(definition).Select(f => $"{f.Field} {f.Rule}");

    private static string FromBase64Url(string key)
    {
        var padded = key.Replace('-', '+').Replace('_', '/');
        return Encoding.UTF8.GetString(Convert.FromBase64String(padded + new string('=', (4 - padded.Length % 4) % 4)));
    }

    [Fact]
    public void TheNorthbankIndexIsValidByStep10sRulesAndPassesTheGovernanceReview()
    {
        var index = NorthbankSchema.NorthbankIndex(1536);
        Assert.Equal("northbank-faq-v1", index.Name);
        Assert.Empty(Schema.ValidateIndex(index));
        Assert.Empty(NorthbankSchema.ReviewGovernance(index));
        Assert.Equal(["id", "title", "chunk", "sourceUri", "status", "effectiveDate", "expiryDate", "contentVector"], index.Fields.Select(f => f.Name));
    }

    [Fact]
    public void GovernanceFieldsAreFilterableAndTypedForRangeFilters()
    {
        var index = NorthbankSchema.NorthbankIndex(1536);
        Assert.Equal(true, ByName(index, "status").Filterable);
        Assert.Equal(false, ByName(index, "status").Searchable);
        Assert.Equal(EdmTypes.DateTimeOffset, ByName(index, "effectiveDate").Type);
        Assert.Equal(true, ByName(index, "expiryDate").Filterable);
    }

    [Fact]
    public void TextFieldsAreSearchableChunkIsNeverFilterableSortableOrFacetable()
    {
        var chunk = ByName(NorthbankSchema.NorthbankIndex(1536), "chunk");
        Assert.Equal(new bool?[] { true, false, false, false, true }, new[] { chunk.Searchable, chunk.Filterable, chunk.Sortable, chunk.Facetable, chunk.Retrievable });
        Assert.Equal(true, ByName(NorthbankSchema.NorthbankIndex(1536), "title").Searchable);
    }

    [Fact]
    public void TheVectorFieldIsAPlaceholderRightDimensionsNotRetrievableWithAProfile()
    {
        var vector = ByName(NorthbankSchema.NorthbankIndex(3072), "contentVector");
        Assert.Equal(3072, vector.Dimensions);
        Assert.Equal(false, vector.Retrievable);
        Assert.Equal("northbank-vector-profile", vector.VectorSearchProfile);
    }

    [Fact]
    public void DocumentKeyIsStableUrlSafeAndDistinctPerChunk()
    {
        var a = NorthbankSchema.DocumentKey(Source.SourceUri, 0);
        Assert.Equal(a, NorthbankSchema.DocumentKey(Source.SourceUri, 0));
        Assert.NotEqual(a, NorthbankSchema.DocumentKey(Source.SourceUri, 1));
        Assert.Matches("^[A-Za-z0-9_=-]+$", a);
        Assert.Equal($"{Source.SourceUri}#0", FromBase64Url(a));
        Assert.Contains("sourceUri", Assert.Throws<ArgumentException>(() => NorthbankSchema.DocumentKey("", 0)).Message);
        Assert.Contains("chunkIndex", Assert.Throws<ArgumentOutOfRangeException>(() => NorthbankSchema.DocumentKey(Source.SourceUri, -1)).Message);
        Assert.Contains("1024", Assert.Throws<ArgumentException>(() => NorthbankSchema.DocumentKey(new string('x', 800), 0)).Message);
    }

    [Fact]
    public void ToSearchDocumentsEmitsOneMergeOrUploadDocumentPerChunkWithDateTimeOffsetValues()
    {
        var docs = NorthbankSchema.ToSearchDocuments(Source);
        Assert.Equal(2, docs.Count);
        var midnight = (int month, int day) => new DateTimeOffset(2026, month, day, 0, 0, 0, TimeSpan.Zero);
        Assert.Equal(
            new SearchDocument(NorthbankSchema.DocumentKey(Source.SourceUri, 1), "Overdraft fees", "There is no fee for an unarranged overdraft.", Source.SourceUri, "approved", midnight(2, 1), midnight(12, 31)),
            docs[1]);
        Assert.Null(NorthbankSchema.ToSearchDocuments(Source with { ExpiryDate = null })[0].ExpiryDate);
    }

    [Fact]
    public void SearchDocumentsSerializeWithTheIndexFieldNamesAndTheBatchAction()
    {
        var json = JsonSerializer.Serialize(NorthbankSchema.ToSearchDocuments(Source with { ExpiryDate = null })[0], new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.StartsWith("{\"@search.action\":\"mergeOrUpload\",\"id\":", json);
        Assert.Contains("\"status\":\"approved\"", json);
        Assert.Contains("\"effectiveDate\":\"2026-02-01T00:00:00+00:00\"", json);
        Assert.Contains("\"expiryDate\":null", json);
    }

    [Fact]
    public void ToSearchDocumentsRejectsDataThatWouldMakeGovernanceFiltersLie()
    {
        string Error(FaqSource source) => Assert.Throws<ArgumentException>(() => NorthbankSchema.ToSearchDocuments(source)).Message;
        Assert.Contains("unknown status", Error(Source with { Status = (FaqStatus)7 }));
        Assert.Contains("real YYYY-MM-DD", Error(Source with { EffectiveDate = "2026-02-30" }));
        Assert.Contains("real YYYY-MM-DD", Error(Source with { EffectiveDate = "01/02/2026" }));
        Assert.Contains("before effectiveDate", Error(Source with { ExpiryDate = "2026-01-01" }));
        Assert.Contains("at least one chunk", Error(Source with { Chunks = [] }));
    }

    [Fact]
    public void ReviewGovernanceCatchesTheClassicSchemaMistakes()
    {
        var index = NorthbankSchema.NorthbankIndex(1536);
        IndexDefinition Change(string name, Func<Field, Field> patch) => index with { Fields = index.Fields.Select(f => f.Name == name ? patch(f) : f).ToList() };
        Assert.Equal(["status governance-filterable"], Findings(Change("status", f => f with { Filterable = false })));
        Assert.Equal(["effectiveDate governance-type"], Findings(Change("effectiveDate", f => f with { Type = EdmTypes.String, Sortable = false })));
        Assert.Equal(["chunk chunk-too-long-to-filter"], Findings(Change("chunk", f => f with { Filterable = true })));
        Assert.Equal(["sourceUri citation-retrievable"], Findings(Change("sourceUri", f => f with { Retrievable = false })));
        Assert.Equal(["title explicit-attributes"], Findings(Change("title", f => f with { Facetable = null })));
        Assert.Equal(["expiryDate missing-field"], Findings(index with { Fields = index.Fields.Where(f => f.Name != "expiryDate").ToList() }));
        Assert.Equal(["status schema", "status governance-type"], Findings(Change("status", f => f with { Searchable = true, Filterable = true, Type = EdmTypes.Int32 })));
    }
}
