using Northbank.Course;
using Xunit;

namespace Northbank.Course.Tests;

public class SchemaTests
{
    private static readonly VectorSearch Vectors = new([new("hnsw-1", "hnsw")], [new("vp-1", "hnsw-1")]);

    private static readonly IndexDefinition Good = new("faq-v1",
    [
        new("id", EdmTypes.String) { Key = true, Searchable = false, Filterable = true, Retrievable = true, Sortable = false, Facetable = false },
        new("title", EdmTypes.String) { Searchable = true, Filterable = false, Retrievable = true, Sortable = false, Facetable = false, Analyzer = "en.microsoft" },
        new("tags", EdmTypes.StringCollection) { Searchable = true, Filterable = true, Retrievable = true, Sortable = false, Facetable = true },
        new("approved", EdmTypes.Boolean) { Searchable = false, Filterable = true, Retrievable = true, Sortable = false, Facetable = true },
        new("effectiveDate", EdmTypes.DateTimeOffset) { Searchable = false, Filterable = true, Retrievable = true, Sortable = true, Facetable = false },
        new("contentVector", EdmTypes.SingleCollection) { Searchable = true, Retrievable = false, Dimensions = 1536, VectorSearchProfile = "vp-1" },
    ])
    { VectorSearch = Vectors };

    private static IndexDefinition WithField(Field field) => Good with { Fields = [.. Good.Fields, field] };

    private static IEnumerable<string> Rules(IndexDefinition definition) => Schema.ValidateIndex(definition).Select(p => $"{p.Path} {p.Rule}");

    [Fact]
    public void AWellFormedDefinitionHasNoProblems() => Assert.Empty(Schema.ValidateIndex(Good));

    [Fact]
    public void RestDefaultsStringsAreSearchableFilterableSortableFacetableAndRetrievableUnlessYouSayOtherwise()
    {
        Assert.Equal(new Attributes(true, true, true, true, true), Schema.EffectiveAttributes(new("s", EdmTypes.String)));
        Assert.Equal(new Attributes(false, true, true, true, true), Schema.EffectiveAttributes(new("n", EdmTypes.Int32)));
        Assert.False(Schema.EffectiveAttributes(new("c", EdmTypes.StringCollection)).Sortable);
        Assert.Equal(new Attributes(true, false, false, false, false), Schema.EffectiveAttributes(new("v", EdmTypes.SingleCollection)));
        Assert.False(Schema.EffectiveAttributes(new("s", EdmTypes.String) { Filterable = false }).Filterable, "explicit values win");
    }

    [Fact]
    public void IndexAndFieldNamesFollowTheNamingRules()
    {
        Assert.Equal(["index index-name"], Rules(Good with { Name = "FAQ" }));
        Assert.Equal(["index index-name"], Rules(Good with { Name = "faq--v1" }));
        Assert.Equal(["index index-name"], Rules(Good with { Name = "-faq" }));
        Assert.Equal(["fields.1title field-name"], Rules(WithField(new("1title", EdmTypes.String))));
        Assert.Equal(["fields.azureSearchScore field-name"], Rules(WithField(new("azureSearchScore", EdmTypes.String))));
        Assert.Equal(["fields.title duplicate-field"], Rules(WithField(new("title", EdmTypes.String) { Sortable = false })));
    }

    [Fact]
    public void ExactlyOneKeyOfTypeEdmStringAndRetrievable()
    {
        Assert.Equal(["index key-count"], Rules(Good with { Fields = Good.Fields.Skip(1).ToList() }));
        Assert.Equal(["index key-count"], Rules(WithField(new("id2", EdmTypes.String) { Key = true })));
        Assert.Equal(["fields.id key-type"], Rules(Good with { Fields = [new("id", EdmTypes.Int32) { Key = true }, .. Good.Fields.Skip(1)] }));
        Assert.Equal(["fields.id key-retrievable"], Rules(Good with { Fields = [Good.Fields[0] with { Retrievable = false }, .. Good.Fields.Skip(1)] }));
    }

    [Fact]
    public void OnlyTextIsFullTextSearchableAndCollectionsCannotBeSorted()
    {
        Assert.Equal(["fields.amount searchable-type"], Rules(WithField(new("amount", EdmTypes.Double) { Searchable = true })));
        Assert.Equal(["fields.flag searchable-type"], Rules(WithField(new("flag", EdmTypes.Boolean) { Searchable = true })));
        Assert.Equal(["fields.labels sortable-type"], Rules(WithField(new("labels", EdmTypes.StringCollection) { Sortable = true })));
    }

    [Fact]
    public void AnalyzersBelongOnSearchableStringsOnly()
    {
        Assert.Equal(["fields.code analyzer-target"], Rules(WithField(new("code", EdmTypes.String) { Searchable = false, Analyzer = "keyword" })));
        Assert.Equal(["fields.n analyzer-target"], Rules(WithField(new("n", EdmTypes.Int64) { Analyzer = "standard.lucene" })));
    }

    [Fact]
    public void VectorFieldsAreSearchableNeverFilterableSortableOrFacetableWithDimensionsAndARealProfile()
    {
        var v = new Field("v2", EdmTypes.SingleCollection) { Dimensions = 3, VectorSearchProfile = "vp-1" };
        Assert.Empty(Rules(WithField(v)));
        Assert.Equal(["fields.v2 vector-searchable"], Rules(WithField(v with { Searchable = false })));
        Assert.Equal(["fields.v2 vector-attributes"], Rules(WithField(v with { Filterable = true })));
        Assert.Equal(["fields.v2 vector-dimensions"], Rules(WithField(v with { Dimensions = null })));
        Assert.Equal(["fields.v2 vector-dimensions"], Rules(WithField(v with { Dimensions = 1 })));
        Assert.Empty(Rules(WithField(v with { Dimensions = 2 })));
        Assert.Equal(["fields.v2 vector-profile"], Rules(WithField(v with { VectorSearchProfile = "missing" })));
        Assert.Equal(["fields.contentVector vector-profile", "fields.v2 vector-profile"],
            Rules(WithField(v) with { VectorSearch = new([], Vectors.Profiles) }));
        Assert.Equal(["fields.v2 analyzer-target"], Rules(WithField(v with { Analyzer = "standard.lucene" })));
    }

    [Fact]
    public void DimensionsOnANonVectorFieldAndUnsupportedTypesAreReported()
    {
        Assert.Equal(["fields.t dimensions-target"], Rules(WithField(new("t", EdmTypes.String) { Sortable = false, Dimensions = 3 })));
        Assert.Equal(["fields.loc unsupported-type"], Rules(WithField(new("loc", "Edm.GeographyPoint"))));
    }
}
