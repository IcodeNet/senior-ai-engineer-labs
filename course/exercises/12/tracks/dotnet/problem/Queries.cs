namespace Northbank.Course;

public enum QueryType { Simple, Full }

/// <summary>Two schema designs for approval: a Boolean <c>approved</c> field, or a lifecycle <c>status</c> string.</summary>
public enum ApprovalDesign { Approved, Status }

/// <param name="Rule">syntax, unknown-field, not-filterable or type-mismatch.</param>
public sealed record FilterProblem(string Rule, string Message);

public static class Queries
{
    /// <summary>An OData string literal: single quotes, with any embedded quote doubled.</summary>
    public static string EscapeODataString(string value) =>
        // TODO: wrap in single quotes and double every embedded quote.
        throw new NotImplementedException("Not implemented: EscapeODataString");

    /// <summary>The filter that keeps drafts, retired and out-of-date answers out of every query.</summary>
    public static string GovernanceFilter(ApprovalDesign design, DateOnly asOf) =>
        // TODO: "approved eq true" or "status eq 'approved'", then effectiveDate le <asOf>T00:00:00Z and (expiryDate eq null or expiryDate ge <asOf>T00:00:00Z).
        throw new NotImplementedException("Not implemented: GovernanceFilter");

    /// <summary>Combine the server's governance filter with an optional caller filter, so that no caller filter can widen it.</summary>
    public static string WithGovernance(string? callerFilter, ApprovalDesign design, DateOnly asOf) =>
        // TODO: the governance filter alone for a null or blank caller filter, otherwise (governance) and (caller).
        throw new NotImplementedException("Not implemented: WithGovernance");

    /// <summary>The parser a search string needs. Prefix queries such as chem* work in both; full Lucene is needed for the rest.</summary>
    public static QueryType RequiredQueryType(string search) =>
        // TODO: ignore escaped characters and phrases; Full for proximity, regex, AND/OR/NOT or !, fielded search, fuzzy, boost, ? and a star that isn't at a term's end.
        throw new NotImplementedException("Not implemented: RequiredQueryType");

    /// <summary>
    /// Prefix, wildcard and regex terms skip the analyzer and match the literal (usually lower-case) tokens in the index,
    /// so lower-case them in the application. Phrases, escaped characters, ordinary terms and AND/OR/NOT are left alone.
    /// </summary>
    public static string LowercasePartialTerms(string search) =>
        // TODO: lower-case regex terms and terms with an unescaped * or ?, keeping any field name prefix as written.
        throw new NotImplementedException("Not implemented: LowercasePartialTerms");

    /// <summary>Check a filter against the schema the way the service would: syntax, field existence, filterability and literal types.</summary>
    public static IReadOnlyList<FilterProblem> ValidateFilter(string filter, IReadOnlyList<Field> fields) =>
        // TODO: tokenize with OData.TokenizeFilter; parse or/and/not/parentheses/comparisons; report unknown-field, not-filterable and
        // type-mismatch; any FormatException, or a filter that doesn't parse, is a single "syntax" problem.
        throw new NotImplementedException("Not implemented: ValidateFilter");
}
