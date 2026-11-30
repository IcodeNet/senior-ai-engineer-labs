// Working index model and validator from step 10. You do not need to change this file.
using System.Text.RegularExpressions;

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
        IsVector(field.Type)
            ? new(field.Searchable ?? true, field.Filterable ?? false, field.Retrievable ?? false, field.Sortable ?? false, field.Facetable ?? false)
            : new(field.Searchable ?? IsText(field.Type), field.Filterable ?? true, field.Retrievable ?? true, field.Sortable ?? !IsCollection(field.Type), field.Facetable ?? true);

    private static readonly Regex IndexName = new("^[a-z0-9][a-z0-9_-]{1,127}$", RegexOptions.CultureInvariant);
    private static readonly Regex FieldName = new("^[A-Za-z][A-Za-z0-9_]{0,127}$", RegexOptions.CultureInvariant);

    public static IReadOnlyList<Problem> ValidateIndex(IndexDefinition definition)
    {
        var problems = new List<Problem>();
        void Add(string path, string rule, string message) => problems.Add(new(path, rule, message));

        if (!IndexName.IsMatch(definition.Name) || definition.Name.Contains("--") || definition.Name.Contains("__"))
            Add("index", "index-name", "index names are 2–128 lower-case letters, digits, dashes or underscores, start with a letter or digit, with no doubled dash or underscore");
        var keys = definition.Fields.Count(f => f.Key == true);
        if (keys != 1) Add("index", "key-count", $"an index needs exactly one key field, found {keys}");

        var seen = new HashSet<string>(StringComparer.Ordinal);
        var profiles = (definition.VectorSearch?.Profiles ?? []).ToDictionary(p => p.Name, p => p.Algorithm, StringComparer.Ordinal);
        var algorithms = (definition.VectorSearch?.Algorithms ?? []).Select(a => a.Name).ToHashSet(StringComparer.Ordinal);

        foreach (var field in definition.Fields)
        {
            var path = $"fields.{field.Name}";
            var attributes = EffectiveAttributes(field);
            if (!FieldName.IsMatch(field.Name) || field.Name.StartsWith("azureSearch", StringComparison.Ordinal))
                Add(path, "field-name", "field names start with a letter, use letters, digits or underscores (at most 128) and cannot begin with 'azureSearch'");
            if (!seen.Add(field.Name)) Add(path, "duplicate-field", $"field {field.Name} is defined more than once");
            if (!EdmTypes.Supported.Contains(field.Type))
            {
                Add(path, "unsupported-type", $"type {field.Type} is not modelled in this course");
                continue;
            }
            if (field.Key == true)
            {
                if (field.Type != EdmTypes.String) Add(path, "key-type", "the key field must be Edm.String");
                if (!attributes.Retrievable) Add(path, "key-retrievable", "the key field must be retrievable");
            }
            if (IsVector(field.Type))
            {
                if (!attributes.Searchable) Add(path, "vector-searchable", "vector fields must be searchable");
                if (attributes.Filterable || attributes.Sortable || attributes.Facetable)
                    Add(path, "vector-attributes", "vector fields cannot be filterable, sortable or facetable");
                if (field.Dimensions is not >= 2)
                    Add(path, "vector-dimensions", "vector fields need integer dimensions of at least 2, equal to the embedding model's output size");
                if (field.VectorSearchProfile is not { } profile || !profiles.TryGetValue(profile, out var algorithm) || !algorithms.Contains(algorithm))
                    Add(path, "vector-profile", "vector fields need a vectorSearchProfile that exists in vectorSearch.profiles and names a defined algorithm");
                if (field.Analyzer is not null) Add(path, "analyzer-target", "vector fields cannot have an analyzer");
                continue;
            }
            if (field.Dimensions is not null || field.VectorSearchProfile is not null)
                Add(path, "dimensions-target", "dimensions and vectorSearchProfile apply only to vector fields");
            if (attributes.Searchable && !IsText(field.Type))
                Add(path, "searchable-type", "only string and string-collection fields are full-text searchable");
            if (attributes.Sortable && IsCollection(field.Type)) Add(path, "sortable-type", "collection fields cannot be sortable");
            if (field.Analyzer is not null && !(IsText(field.Type) && attributes.Searchable))
                Add(path, "analyzer-target", "an analyzer applies only to searchable string fields");
        }
        return problems;
    }
}
