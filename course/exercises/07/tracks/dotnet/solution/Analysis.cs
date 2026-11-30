// Working analyzer and inverted index from step 06. You do not need to change this file.
using System.Text.RegularExpressions;

namespace Northbank.Course;

/// <param name="Stopwords">Compared after lower-casing. Azure's standard analyzer has an empty stopword list unless you configure one.</param>
public sealed record Analyzer(bool Lowercase, IReadOnlyList<string> Stopwords)
{
    public static readonly Analyzer Standard = new(true, []);
    public static readonly Analyzer EnglishStop = new(true, ["a", "an", "and", "the", "of", "to", "in", "is", "for", "my", "do", "i"]);
}

/// <param name="Position">Position in the original token stream. Removing a stopword leaves a gap, so phrase queries stay honest.</param>
public readonly record struct Token(string Term, int Position);

public sealed record Posting(string Id, int Tf, IReadOnlyList<int> Positions);

public sealed record Document(string Id, string Text);

/// <param name="DocLength">Number of indexed tokens per document, after stopword removal. BM25 needs it.</param>
/// <param name="Postings">Term → postings, sorted by document id.</param>
public sealed record InvertedIndex(int DocCount, IReadOnlyDictionary<string, int> DocLength, IReadOnlyDictionary<string, IReadOnlyList<Posting>> Postings);

public static class Analysis
{
    private static readonly Regex Word = new(@"[\p{L}\p{N}]+(?:(?:(?<=\p{L})['’](?=\p{L})|(?<=\p{N})[.,](?=\p{N}))[\p{L}\p{N}]+)*", RegexOptions.CultureInvariant);

    /// <summary>
    /// A simplified standard tokenizer: runs of letters and digits; an apostrophe between letters stays inside the word
    /// ("northbank's"); a dot or comma between digits stays inside the number ("39.9"). Everything else separates tokens,
    /// so "ERR-4021" becomes "ERR" and "4021". The real standard tokenizer follows Unicode text segmentation (UAX #29).
    /// </summary>
    public static IReadOnlyList<string> Tokenize(string text) => Word.Matches(text).Select(m => m.Value).ToList();

    public static IReadOnlyList<Token> Analyze(string text, Analyzer analyzer)
    {
        var stop = analyzer.Stopwords.Select(w => w.ToLowerInvariant()).ToHashSet(StringComparer.Ordinal);
        return Tokenize(text)
            .Select((raw, position) => new Token(analyzer.Lowercase ? raw.ToLowerInvariant() : raw, position))
            .Where(token => !stop.Contains(token.Term.ToLowerInvariant()))
            .ToList();
    }

    public static InvertedIndex BuildIndex(IEnumerable<Document> docs, Analyzer analyzer)
    {
        var all = docs.ToList();
        var postings = new SortedDictionary<string, List<Posting>>(StringComparer.Ordinal);
        var docLength = new SortedDictionary<string, int>(StringComparer.Ordinal);
        foreach (var doc in all.OrderBy(d => d.Id, StringComparer.Ordinal))
        {
            if (docLength.ContainsKey(doc.Id)) throw new ArgumentException($"duplicate document id: {doc.Id}", nameof(docs));
            var tokens = Analyze(doc.Text, analyzer);
            docLength[doc.Id] = tokens.Count;
            foreach (var group in tokens.GroupBy(t => t.Term, StringComparer.Ordinal))
            {
                var positions = group.Select(t => t.Position).ToList();
                if (!postings.TryGetValue(group.Key, out var list)) postings[group.Key] = list = [];
                list.Add(new(doc.Id, positions.Count, positions));
            }
        }
        return new(all.Count, docLength, postings.ToDictionary(p => p.Key, p => (IReadOnlyList<Posting>)p.Value, StringComparer.Ordinal));
    }

    /// <summary>Analyze the query with the same analyzer as the index, or terms won't line up.</summary>
    private static List<List<string>> QueryTerms(InvertedIndex index, string query, Analyzer analyzer) =>
        Analyze(query, analyzer).Select(t => t.Term).Distinct(StringComparer.Ordinal)
            .Select(term => index.Postings.TryGetValue(term, out var list) ? list.Select(p => p.Id).ToList() : [])
            .ToList();

    /// <summary>searchMode "any": documents containing at least one query term.</summary>
    public static IReadOnlyList<string> MatchAny(InvertedIndex index, string query, Analyzer analyzer) =>
        QueryTerms(index, query, analyzer).SelectMany(ids => ids).Distinct().Order(StringComparer.Ordinal).ToList();

    /// <summary>searchMode "all": documents containing every query term. A query that analyzes to nothing matches nothing.</summary>
    public static IReadOnlyList<string> MatchAll(InvertedIndex index, string query, Analyzer analyzer)
    {
        var lists = QueryTerms(index, query, analyzer);
        if (lists.Count == 0) return [];
        return lists.Skip(1).Aggregate((IEnumerable<string>)lists[0], (acc, ids) => acc.Intersect(ids)).Order(StringComparer.Ordinal).ToList();
    }
}
