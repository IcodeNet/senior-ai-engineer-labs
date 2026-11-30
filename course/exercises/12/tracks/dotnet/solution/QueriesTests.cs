using Northbank.Course;
using Xunit;

namespace Northbank.Course.Tests;

public class QueriesTests
{
    private static readonly DateOnly AsOf = new(2026, 11, 28);

    private static readonly Field[] Common =
    [
        new("id", EdmTypes.String) { Key = true, Searchable = false, Filterable = true },
        new("chunk", EdmTypes.String) { Searchable = true, Filterable = false, Sortable = false, Facetable = false },
        new("category", EdmTypes.String) { Searchable = false, Filterable = true },
        new("effectiveDate", EdmTypes.DateTimeOffset) { Filterable = true },
        new("expiryDate", EdmTypes.DateTimeOffset) { Filterable = true },
        new("tags", EdmTypes.StringCollection) { Filterable = true },
        new("contentVector", EdmTypes.SingleCollection) { Searchable = true, Dimensions = 3, VectorSearchProfile = "p" },
    ];

    private static readonly Field[] StatusSchema = [.. Common, new("status", EdmTypes.String) { Searchable = false, Filterable = true }];
    private static readonly Field[] ApprovedSchema = [.. Common, new("approved", EdmTypes.Boolean) { Filterable = true }];

    private static IEnumerable<string> Rules(string filter, IReadOnlyList<Field> fields) => Queries.ValidateFilter(filter, fields).Select(p => p.Rule);

    [Theory]
    [InlineData("chem*")]
    [InlineData("card refund")]
    [InlineData("\"lost card\" +freeze")]
    [InlineData("overdraft -fee")]
    [InlineData("motel+(wifi|luxury)")]
    [InlineData("*")]
    [InlineData("ERR-4021")]
    [InlineData("card\\*s")] // an escaped operator is just a character
    [InlineData("\"title: refund\"")] // a colon inside a phrase is not fielded search
    [InlineData("\"card AND refund\"")] // AND inside a phrase is just a word
    [InlineData("\"non*al\"")] // a star inside a phrase is not a wildcard
    public void SimpleSyntaxCoversTermsPhrasesOperatorsAndPrefixSearch(string search) =>
        Assert.Equal(QueryType.Simple, Queries.RequiredQueryType(search));

    [Theory]
    [InlineData("non*al")]
    [InlineData("c?rd")]
    [InlineData("refnud~")]
    [InlineData("refnud~1")]
    [InlineData("\"card fee\"~3")]
    [InlineData("/.*numeric/")]
    [InlineData("title:refund")]
    [InlineData("refund^3")]
    [InlineData("card AND refund")]
    [InlineData("card OR refund")]
    [InlineData("wifi !luxury")]
    public void FullLuceneIsNeededForInfixWildcardsFuzzyProximityRegexFieldedSearchBoostsAndOperators(string search) =>
        Assert.Equal(QueryType.Full, Queries.RequiredQueryType(search));

    [Fact]
    public void PartialTermsBypassTheAnalyzerSoTheyAreLowerCasedInTheApplication()
    {
        Assert.Equal("contoso*", Queries.LowercasePartialTerms("Contoso*"));
        Assert.Equal("Lost card*", Queries.LowercasePartialTerms("Lost CARD*")); // ordinary terms are left for the analyzer
        Assert.Equal("c?rd AND non*al", Queries.LowercasePartialTerms("C?RD AND Non*Al")); // operators keep their capitals
        Assert.Equal("/[mh]otel/", Queries.LowercasePartialTerms("/[MH]otel/"));
        Assert.Equal("\"Lost Card*\" refund*", Queries.LowercasePartialTerms("\"Lost Card*\" Refund*")); // phrases are analyzed, not wildcards
        Assert.Equal("Title:refund*", Queries.LowercasePartialTerms("Title:Refund*")); // field names are case-sensitive
        Assert.Equal("ERR\\*Code", Queries.LowercasePartialTerms("ERR\\*Code")); // an escaped star is not a wildcard
    }

    [Fact]
    public void EscapeODataStringDoublesEmbeddedQuotesSoUserInputStaysASingleLiteral()
    {
        Assert.Equal("'O''Brien'", Queries.EscapeODataString("O'Brien"));
        const string attack = "cards' or status eq 'draft";
        var tokens = OData.TokenizeFilter($"category eq {Queries.EscapeODataString(attack)}");
        Assert.Equal([TokenKind.Field, TokenKind.Op, TokenKind.String], tokens.Select(t => t.Kind));
        Assert.Equal(attack, tokens[2].Value);
    }

    [Fact]
    public void GovernanceFilterDependsOnTheSchemaDesign()
    {
        Assert.Equal(
            "approved eq true and effectiveDate le 2026-11-28T00:00:00Z and (expiryDate eq null or expiryDate ge 2026-11-28T00:00:00Z)",
            Queries.GovernanceFilter(ApprovalDesign.Approved, AsOf));
        Assert.Equal(
            "status eq 'approved' and effectiveDate le 2026-11-28T00:00:00Z and (expiryDate eq null or expiryDate ge 2026-11-28T00:00:00Z)",
            Queries.GovernanceFilter(ApprovalDesign.Status, AsOf));
    }

    [Fact]
    public void EachGovernanceFilterIsValidOnlyAgainstItsOwnSchemaDesign()
    {
        Assert.Empty(Rules(Queries.GovernanceFilter(ApprovalDesign.Status, AsOf), StatusSchema));
        Assert.Empty(Rules(Queries.GovernanceFilter(ApprovalDesign.Approved, AsOf), ApprovedSchema));
        Assert.Equal(["unknown-field"], Rules("approved eq true", StatusSchema));
        Assert.Equal(["unknown-field"], Rules("status eq 'approved'", ApprovedSchema));
        Assert.Equal(["type-mismatch"], Rules("approved eq 'true'", ApprovedSchema)); // a quoted 'true' is a string, not a Boolean
        Assert.Equal(["type-mismatch"], Rules("status eq true", StatusSchema));
    }

    [Fact]
    public void WithGovernanceParenthesisesTheCallerFilterSoOrCannotWidenTheResult()
    {
        var combined = Queries.WithGovernance("category eq 'cards' or category eq 'loans'", ApprovalDesign.Status, AsOf);
        Assert.Equal($"({Queries.GovernanceFilter(ApprovalDesign.Status, AsOf)}) and (category eq 'cards' or category eq 'loans')", combined);
        Assert.Empty(Rules(combined, StatusSchema));
        Assert.Equal(Queries.GovernanceFilter(ApprovalDesign.Status, AsOf), Queries.WithGovernance(null, ApprovalDesign.Status, AsOf));
        Assert.Equal(Queries.GovernanceFilter(ApprovalDesign.Status, AsOf), Queries.WithGovernance("   ", ApprovalDesign.Status, AsOf));
    }

    [Fact]
    public void ValidateFilterReportsFieldsThatAreMissingOrNotFilterable()
    {
        Assert.Equal(["not-filterable"], Rules("chunk eq 'refund'", StatusSchema)); // chunk is searchable text, not a filter field
        Assert.Equal(["not-filterable"], Rules("contentVector eq 1", StatusSchema));
        Assert.Equal(["unknown-field"], Rules("owner eq 'ops'", StatusSchema));
    }

    [Fact]
    public void ValidateFilterChecksLiteralTypesAndBooleanOperators()
    {
        Assert.Equal(["type-mismatch"], Rules("effectiveDate le '2026-11-28'", StatusSchema)); // DateTimeOffset literals are not quoted
        Assert.Empty(Rules("effectiveDate le 2026-11-28T00:00:00Z", StatusSchema));
        Assert.Equal(["type-mismatch"], Rules("approved gt false", ApprovedSchema));
        Assert.Empty(Rules("approved", ApprovedSchema)); // a Boolean field can stand alone
        Assert.Equal(["type-mismatch"], Rules("category", StatusSchema));
        Assert.Equal(["type-mismatch"], Rules("tags eq 'x'", StatusSchema)); // collections need any/all
        Assert.Empty(Rules("expiryDate eq null", StatusSchema));
    }

    [Theory]
    [InlineData("not status eq 'approved'")]
    [InlineData("status eq 'approved' and")]
    [InlineData("(status eq 'approved'")]
    [InlineData("status eq 'approved")]
    [InlineData("search.in(category, 'a,b')")]
    [InlineData("")]
    public void ValidateFilterRejectsBadSyntaxIncludingNotWithoutParentheses(string filter)
    {
        Assert.Equal(["syntax"], Rules(filter, StatusSchema));
        Assert.StartsWith("syntax: ", Queries.ValidateFilter(filter, StatusSchema)[0].Message);
    }

    [Fact]
    public void NotWithParenthesesIsValid() => Assert.Empty(Rules("not (status eq 'approved')", StatusSchema));
}
