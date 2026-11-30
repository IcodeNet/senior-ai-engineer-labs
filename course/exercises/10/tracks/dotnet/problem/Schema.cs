namespace Northbank.Course;

/// <summary>The subset of Azure AI Search EDM types this course models.</summary>
public static class EdmTypes
{
    public const string String = "Edm.String";
    public const string StringCollection = "Collection(Edm.String)";
    public const string Boolean = "Edm.Boolean";
    public const string Int32 = "Edm.Int32";
    public const string Int64 = "Edm.Int64";
    public const string Double = "Edm.Double";
    public const string DateTimeOffset = "Edm.DateTimeOffset";
    public const string SingleCollection = "Collection(Edm.Single)";

    public static readonly IReadOnlyList<string> Supported = [String, StringCollection, Boolean, Int32, Int64, Double, DateTimeOffset, SingleCollection];
}

/// <summary>
/// A field as it appears in the <c>fields</c> array of a Create Index request body. A null attribute is one the request
/// leaves out, so the service applies its default.
/// </summary>
public sealed record Field(string Name, string Type)
{
    public bool? Key { get; init; }
    public bool? Searchable { get; init; }
    public bool? Filterable { get; init; }
    public bool? Retrievable { get; init; }
    public bool? Sortable { get; init; }
    public bool? Facetable { get; init; }
    public string? Analyzer { get; init; }
    public int? Dimensions { get; init; }
    public string? VectorSearchProfile { get; init; }
}

public sealed record VectorAlgorithm(string Name, string Kind);
public sealed record VectorProfile(string Name, string Algorithm);
public sealed record VectorSearch(IReadOnlyList<VectorAlgorithm> Algorithms, IReadOnlyList<VectorProfile> Profiles);

public sealed record IndexDefinition(string Name, IReadOnlyList<Field> Fields)
{
    public string? Description { get; init; }
    public VectorSearch? VectorSearch { get; init; }
}

public readonly record struct Attributes(bool Searchable, bool Filterable, bool Retrievable, bool Sortable, bool Facetable);

/// <param name="Path">"index" or "fields.&lt;name&gt;".</param>
/// <param name="Rule">
/// index-name, field-name, duplicate-field, unsupported-type, key-count, key-type, key-retrievable, searchable-type,
/// sortable-type, analyzer-target, vector-searchable, vector-attributes, vector-dimensions, vector-profile or dimensions-target.
/// </param>
public sealed record Problem(string Path, string Rule, string Message);

public static class Schema
{
    public static bool IsVector(string type) => type == EdmTypes.SingleCollection;
    private static bool IsText(string type) => type is EdmTypes.String or EdmTypes.StringCollection;
    private static bool IsCollection(string type) => type.StartsWith("Collection(", StringComparison.Ordinal);

    /// <summary>
    /// The attributes a field ends up with when you send it to the REST API. REST turns most attributes on by default where the
    /// type allows them; vector fields default to not retrievable. The .NET SDK's SimpleField and SearchableField default them
    /// off instead, which is one reason to set every attribute explicitly.
    /// </summary>
    public static Attributes EffectiveAttributes(Field field) =>
        // TODO: vector fields default to searchable only; other fields default to searchable for text types, filterable, retrievable,
        // sortable unless a collection, and facetable. An explicit value always wins.
        throw new NotImplementedException("Not implemented: EffectiveAttributes");

    public static IReadOnlyList<Problem> ValidateIndex(IndexDefinition definition) =>
        // TODO: report each rule listed on Problem, with path "index" or "fields.<name>": names, exactly one Edm.String retrievable key,
        // duplicates, unsupported types (then skip the field), the vector rules, then dimensions, searchable, sortable and analyzer targets.
        throw new NotImplementedException("Not implemented: ValidateIndex");
}
