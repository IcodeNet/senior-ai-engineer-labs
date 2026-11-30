using System.Globalization;
using System.Text.RegularExpressions;

namespace Northbank.Course;

public enum QueryType { Simple, Full }

/// <summary>Two schema designs for approval: a Boolean <c>approved</c> field, or a lifecycle <c>status</c> string.</summary>
public enum ApprovalDesign { Approved, Status }

/// <param name="Rule">syntax, unknown-field, not-filterable or type-mismatch.</param>
public sealed record FilterProblem(string Rule, string Message);

public static class Queries
{
    /// <summary>An OData string literal: single quotes, with any embedded quote doubled.</summary>
    public static string EscapeODataString(string value) => $"'{value.Replace("'", "''")}'";

    /// <summary>The filter that keeps drafts, retired and out-of-date answers out of every query.</summary>
    public static string GovernanceFilter(ApprovalDesign design, DateOnly asOf)
    {
        var at = $"{asOf.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}T00:00:00Z";
        var approval = design == ApprovalDesign.Approved ? "approved eq true" : "status eq 'approved'";
        return $"{approval} and effectiveDate le {at} and (expiryDate eq null or expiryDate ge {at})";
    }

    /// <summary>Combine the server's governance filter with an optional caller filter, so that no caller filter can widen it.</summary>
    public static string WithGovernance(string? callerFilter, ApprovalDesign design, DateOnly asOf)
    {
        var governance = GovernanceFilter(design, asOf);
        return string.IsNullOrWhiteSpace(callerFilter) ? governance : $"({governance}) and ({callerFilter})";
    }

    private static readonly Regex Escaped = new(@"\\.", RegexOptions.CultureInvariant);
    private static readonly Regex Proximity = new("\"[^\"]*\"~[0-9]*", RegexOptions.CultureInvariant);
    private static readonly Regex Phrase = new("\"[^\"]*\"", RegexOptions.CultureInvariant);
    private static readonly Regex RegexTerm = new(@"(^|[\s(])/[^/]*/(?=$|[\s)])", RegexOptions.CultureInvariant);
    private static readonly Regex TermSeparators = new(@"[\s()|+]+", RegexOptions.CultureInvariant);
    private static readonly Regex FieldPrefix = new("^[A-Za-z_][A-Za-z0-9_/]*:", RegexOptions.CultureInvariant);
    private static readonly Regex Fuzzy = new("~[0-9]*$", RegexOptions.CultureInvariant);

    /// <summary>The parser a search string needs. Prefix queries such as chem* work in both; full Lucene is needed for the rest.</summary>
    public static QueryType RequiredQueryType(string search)
    {
        var unescaped = Escaped.Replace(search, "x");
        if (Proximity.IsMatch(unescaped)) return QueryType.Full;
        var withoutPhrases = Phrase.Replace(unescaped, " ");
        if (RegexTerm.IsMatch(withoutPhrases)) return QueryType.Full;
        foreach (var raw in TermSeparators.Split(withoutPhrases).Where(t => t.Length > 0))
        {
            var term = raw.TrimStart('-');
            if (term is "AND" or "OR" or "NOT" || term.StartsWith('!')) return QueryType.Full; // text operators; ! is NOT in full syntax
            if (FieldPrefix.IsMatch(term)) return QueryType.Full; // fielded search
            if (Fuzzy.IsMatch(term) || term.Contains('^')) return QueryType.Full; // fuzzy or term boost
            if (term.Contains('?')) return QueryType.Full; // single-character wildcard
            var star = term.IndexOf('*');
            if (star != -1 && star != term.Length - 1) return QueryType.Full; // infix or leading wildcard
        }
        return QueryType.Simple;
    }

    private static readonly Regex SearchToken = new("\"[^\"]*\"|\\\\.|/[^/]*/|[^\\s()\"]+", RegexOptions.CultureInvariant);

    /// <summary>
    /// Prefix, wildcard and regex terms skip the analyzer and match the literal (usually lower-case) tokens in the index,
    /// so lower-case them in the application. Phrases, escaped characters, ordinary terms and AND/OR/NOT are left alone.
    /// </summary>
    public static string LowercasePartialTerms(string search) =>
        SearchToken.Replace(search, match =>
        {
            var token = match.Value;
            if (token.StartsWith('"') || token.StartsWith('\\')) return token;
            if (token.StartsWith('/') && token.EndsWith('/') && token.Length > 1) return token.ToLowerInvariant();
            if (Escaped.Replace(token, "").IndexOfAny(['*', '?']) == -1) return token;
            var field = FieldPrefix.Match(token) is { Success: true } m ? m.Value : ""; // field names are case-sensitive: keep them
            return field + token[field.Length..].ToLowerInvariant();
        });

    private static readonly Dictionary<string, TokenKind> Literals = new()
    {
        [EdmTypes.String] = TokenKind.String,
        [EdmTypes.Boolean] = TokenKind.Boolean,
        [EdmTypes.Int32] = TokenKind.Number,
        [EdmTypes.Int64] = TokenKind.Number,
        [EdmTypes.Double] = TokenKind.Number,
        [EdmTypes.DateTimeOffset] = TokenKind.DateTime,
    };

    private static readonly HashSet<TokenKind> LiteralKinds = [TokenKind.String, TokenKind.Number, TokenKind.Boolean, TokenKind.Null, TokenKind.DateTime];

    /// <summary>Check a filter against the schema the way the service would: syntax, field existence, filterability and literal types.</summary>
    public static IReadOnlyList<FilterProblem> ValidateFilter(string filter, IReadOnlyList<Field> fields)
    {
        try
        {
            return new FilterChecker(OData.TokenizeFilter(filter), fields).Check();
        }
        catch (FormatException error)
        {
            return [new("syntax", error.Message)];
        }
    }

    /// <summary>A recursive-descent pass: expression = conjunction (or conjunction)*, conjunction = factor (and factor)*.</summary>
    private sealed class FilterChecker(IReadOnlyList<FilterToken> tokens, IReadOnlyList<Field> fields)
    {
        private readonly Dictionary<string, Field> byName = fields.ToDictionary(f => f.Name, StringComparer.Ordinal);
        private readonly List<FilterProblem> problems = [];
        private int i;

        private FilterToken? Peek(int ahead = 0) => i + ahead < tokens.Count ? tokens[i + ahead] : null;
        private static FormatException Fail(string message) => new($"syntax: {message}");

        public List<FilterProblem> Check()
        {
            if (tokens.Count == 0) throw Fail("empty filter");
            Expression();
            if (i < tokens.Count) throw Fail($"unexpected '{tokens[i].Value}'");
            return problems;
        }

        private Field? CheckField(string name)
        {
            if (!byName.TryGetValue(name, out var field))
            {
                problems.Add(new("unknown-field", $"{name} is not a field in the index"));
                return null;
            }
            if (Schema.IsVector(field.Type) || !Schema.EffectiveAttributes(field).Filterable)
            {
                problems.Add(new("not-filterable", $"{name} is not filterable"));
                return null;
            }
            return field;
        }

        private void Comparison()
        {
            if (Peek() is not { Kind: TokenKind.Field } name) throw Fail($"expected a field, found {(Peek() is { } t ? $"'{t.Value}'" : "the end")}");
            i++;
            if (Peek() is not { Kind: TokenKind.Op } op)
            {
                // A bare field is a valid Boolean expression only for Edm.Boolean fields.
                if (CheckField(name.Value) is { } bare && bare.Type != EdmTypes.Boolean)
                    problems.Add(new("type-mismatch", $"{name.Value} is {bare.Type}; only a Boolean field can stand alone"));
                return;
            }
            i++;
            if (Peek() is not { } literal || !LiteralKinds.Contains(literal.Kind)) throw Fail($"expected a literal after {op.Value}");
            i++;
            if (CheckField(name.Value) is not { } field || literal.Kind == TokenKind.Null) return;
            if (!Literals.TryGetValue(field.Type, out var allowed))
                problems.Add(new("type-mismatch", $"{name.Value} is {field.Type}; collections need any/all, outside this subset"));
            else if (allowed != literal.Kind)
                problems.Add(new("type-mismatch", $"{name.Value} is {field.Type} but is compared with a {literal.Kind.ToString().ToLowerInvariant()} literal ({literal.Value})"));
            else if (field.Type == EdmTypes.Boolean && op.Value is not ("eq" or "ne"))
                problems.Add(new("type-mismatch", $"{name.Value} is Edm.Boolean: use eq or ne"));
        }

        private void Factor()
        {
            if (Peek() is { Kind: TokenKind.Not })
            {
                i++;
                if (Peek() is { Kind: TokenKind.Field } && Peek(1) is { Kind: TokenKind.Op }) throw Fail("not binds tighter than comparisons: write not (field op value)");
                Factor();
                return;
            }
            if (Peek() is { Kind: TokenKind.LParen })
            {
                i++;
                Expression();
                if (Peek() is not { Kind: TokenKind.RParen }) throw Fail("missing ')'");
                i++;
                return;
            }
            Comparison();
        }

        private void Conjunction()
        {
            Factor();
            while (Peek() is { Kind: TokenKind.And })
            {
                i++;
                Factor();
            }
        }

        private void Expression()
        {
            Conjunction();
            while (Peek() is { Kind: TokenKind.Or })
            {
                i++;
                Conjunction();
            }
        }
    }
}
