namespace Northbank.Course;

public sealed record Bm25Options(double K1 = 1.2, double B = 0.75, int Top = 5);
public sealed record Scored(string Id, double Score);
public sealed record TermExplanation(string Term, int Tf, int Df, double Idf, double Weight);

public static class Ranking
{
    /// <summary>Rarer terms weigh more. The +1 inside the log keeps idf positive even for a term in every document.</summary>
    public static double Idf(int docCount, int df)
    {
        if (df < 0 || df > docCount) throw new ArgumentOutOfRangeException(nameof(df), $"df must be between 0 and {docCount}");
        return Math.Log(1 + (docCount - df + 0.5) / (df + 0.5));
    }

    /// <summary>One term's contribution: saturating term frequency (k1) and length normalisation (b), scaled by idf.</summary>
    public static double TermWeight(int tf, int docLength, double avgDocLength, double termIdf, double k1 = 1.2, double b = 0.75)
    {
        if (tf == 0) return 0;
        var norm = 1 - b + b * docLength / avgDocLength;
        return termIdf * (tf * (k1 + 1)) / (tf + k1 * norm);
    }

    private static double AverageLength(InvertedIndex index) => index.DocLength.Values.Average();

    private static IEnumerable<string> DistinctTerms(string query, Analyzer analyzer) =>
        Analysis.Analyze(query, analyzer).Select(t => t.Term).Distinct(StringComparer.Ordinal);

    private static IReadOnlyList<Posting> PostingsOf(InvertedIndex index, string term) =>
        index.Postings.TryGetValue(term, out var postings) ? postings : [];

    /// <summary>Explain one document's score term by term, the question every relevance review starts with.</summary>
    public static IReadOnlyList<TermExplanation> Explain(InvertedIndex index, string query, string id, Analyzer analyzer, Bm25Options? options = null)
    {
        var o = options ?? new();
        var avg = AverageLength(index);
        return DistinctTerms(query, analyzer).Select(term =>
        {
            var postings = PostingsOf(index, term);
            var tf = postings.FirstOrDefault(p => p.Id == id)?.Tf ?? 0;
            var termIdf = Idf(index.DocCount, postings.Count);
            return new TermExplanation(term, tf, postings.Count, termIdf, TermWeight(tf, index.DocLength.GetValueOrDefault(id), avg, termIdf, o.K1, o.B));
        }).ToList();
    }

    public static IReadOnlyList<Scored> Bm25(InvertedIndex index, string query, Analyzer analyzer, Bm25Options? options = null)
    {
        var o = options ?? new();
        if (index.DocCount == 0) return [];
        var avg = AverageLength(index);
        var scores = new Dictionary<string, double>(StringComparer.Ordinal);
        foreach (var term in DistinctTerms(query, analyzer))
        {
            var postings = PostingsOf(index, term);
            var termIdf = Idf(index.DocCount, postings.Count);
            foreach (var p in postings)
                scores[p.Id] = scores.GetValueOrDefault(p.Id) + TermWeight(p.Tf, index.DocLength[p.Id], avg, termIdf, o.K1, o.B);
        }
        return scores
            .Where(s => s.Value > 0)
            .OrderByDescending(s => s.Value)
            .ThenBy(s => s.Key, StringComparer.Ordinal)
            .Take(o.Top)
            .Select(s => new Scored(s.Key, s.Value))
            .ToList();
    }
}
