// A tokenizer for the subset of OData $filter syntax this lab uses. You do not need to change this file.
// Supported: field paths, eq ne gt ge lt le, and or not, parentheses, and literals: 'strings' (with '' for a quote),
// numbers, true, false, null and DateTimeOffset values such as 2026-11-28T00:00:00Z. Functions (search.in,
// search.ismatch, geo.distance) and any/all lambdas are real OData features that this subset rejects.
using System.Text;
using System.Text.RegularExpressions;

namespace Northbank.Course;

public enum TokenKind { LParen, RParen, And, Or, Not, Op, Field, String, Number, Boolean, Null, DateTime }

public readonly record struct FilterToken(TokenKind Kind, string Value);

public static class OData
{
    private static readonly HashSet<string> Ops = ["eq", "ne", "gt", "ge", "lt", "le"];
    private static readonly Regex DateTimeLiteral = new(@"\G[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,7})?)?(?:Z|[+-][0-9]{2}:[0-9]{2})", RegexOptions.CultureInvariant);
    private static readonly Regex NumberLiteral = new(@"\G-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?", RegexOptions.CultureInvariant);
    private static readonly Regex Identifier = new(@"\G[A-Za-z_][A-Za-z0-9_]*(?:/[A-Za-z_][A-Za-z0-9_]*)*", RegexOptions.CultureInvariant);
    private static readonly Regex OpenParen = new(@"\G\s*\(", RegexOptions.CultureInvariant);

    /// <exception cref="FormatException">The filter is outside the subset; the message starts with "syntax:".</exception>
    public static IReadOnlyList<FilterToken> TokenizeFilter(string filter)
    {
        var tokens = new List<FilterToken>();
        var i = 0;
        while (true)
        {
            while (i < filter.Length && char.IsWhiteSpace(filter[i])) i++;
            if (i >= filter.Length) return tokens;
            var c = filter[i];
            if (c is '(' or ')')
            {
                tokens.Add(new(c == '(' ? TokenKind.LParen : TokenKind.RParen, c.ToString()));
                i++;
                continue;
            }
            if (c == '\'')
            {
                var value = new StringBuilder();
                i++;
                while (true)
                {
                    if (i >= filter.Length) throw new FormatException("syntax: unterminated string literal");
                    if (filter[i] == '\'')
                    {
                        if (i + 1 < filter.Length && filter[i + 1] == '\'')
                        {
                            value.Append('\'');
                            i += 2;
                            continue;
                        }
                        break;
                    }
                    value.Append(filter[i++]);
                }
                tokens.Add(new(TokenKind.String, value.ToString()));
                i++;
                continue;
            }
            if (DateTimeLiteral.Match(filter, i) is { Success: true } datetime)
            {
                tokens.Add(new(TokenKind.DateTime, datetime.Value));
                i += datetime.Length;
                continue;
            }
            if (NumberLiteral.Match(filter, i) is { Success: true } number)
            {
                tokens.Add(new(TokenKind.Number, number.Value));
                i += number.Length;
                continue;
            }
            if (Identifier.Match(filter, i) is { Success: true } identifier)
            {
                var word = identifier.Value;
                i += word.Length;
                var keyword = word is "and" or "or" or "not";
                if ((i < filter.Length && filter[i] == '.') || (!keyword && OpenParen.IsMatch(filter, i)))
                    throw new FormatException($"syntax: functions such as {word}.… are outside this lab's subset");
                tokens.Add(word switch
                {
                    "and" => new(TokenKind.And, word),
                    "or" => new(TokenKind.Or, word),
                    "not" => new(TokenKind.Not, word),
                    "true" or "false" => new(TokenKind.Boolean, word),
                    "null" => new(TokenKind.Null, word),
                    _ when Ops.Contains(word) => new(TokenKind.Op, word),
                    _ => new(TokenKind.Field, word),
                });
                continue;
            }
            throw new FormatException($"syntax: unexpected character '{c}'");
        }
    }
}
