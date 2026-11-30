namespace Northbank.Course;

public sealed record Bm25Options(double K1 = 1.2, double B = 0.75, int Top = 5);
public sealed record Scored(string Id, double Score);
public sealed record TermExplanation(string Term, int Tf, int Df, double Idf, double Weight);

public static class Ranking
{
    /// <summary>Rarer terms weigh more. The +1 inside the log keeps idf positive even for a term in every document.</summary>
    public static double Idf(int docCount, int df) =>
        // TODO: ln(1 + (N - df + 0.5) / (df + 0.5)); throw ArgumentOutOfRangeException("df must be between 0 and N") when df is outside 0..N.
        throw new NotImplementedException("Not implemented: Idf");

    /// <summary>One term's contribution: saturating term frequency (k1) and length normalisation (b), scaled by idf.</summary>
    public static double TermWeight(int tf, int docLength, double avgDocLength, double termIdf, double k1 = 1.2, double b = 0.75) =>
        // TODO: idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * docLength / avgDocLength)); 0 when tf is 0.
        throw new NotImplementedException("Not implemented: TermWeight");

    /// <summary>Explain one document's score term by term, the question every relevance review starts with.</summary>
    public static IReadOnlyList<TermExplanation> Explain(InvertedIndex index, string query, string id, Analyzer analyzer, Bm25Options? options = null) =>
        // TODO: one entry per distinct analyzed query term: tf in this document, df, idf and its TermWeight.
        throw new NotImplementedException("Not implemented: Explain");

    public static IReadOnlyList<Scored> Bm25(InvertedIndex index, string query, Analyzer analyzer, Bm25Options? options = null) =>
        // TODO: sum TermWeight over distinct analyzed query terms for each document in the postings; drop zero scores; sort by score then id; keep Top (default 5).
        throw new NotImplementedException("Not implemented: Bm25");
}
