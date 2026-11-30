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
    /// <summary>
    /// A simplified standard tokenizer: runs of letters and digits; an apostrophe between letters stays inside the word
    /// ("northbank's"); a dot or comma between digits stays inside the number ("39.9"). Everything else separates tokens,
    /// so "ERR-4021" becomes "ERR" and "4021". The real standard tokenizer follows Unicode text segmentation (UAX #29).
    /// </summary>
    public static IReadOnlyList<string> Tokenize(string text) =>
        // TODO: match runs of \p{L}\p{N} with a Regex; join an apostrophe between letters and a dot or comma between digits.
        throw new NotImplementedException("Not implemented: Tokenize");

    public static IReadOnlyList<Token> Analyze(string text, Analyzer analyzer) =>
        // TODO: tokenize, lower-case if asked, drop stopwords (compared lower-cased) but keep each surviving token's original position.
        throw new NotImplementedException("Not implemented: Analyze");

    public static InvertedIndex BuildIndex(IEnumerable<Document> docs, Analyzer analyzer) =>
        // TODO: order docs by id; per document collect positions per term; DocLength = tokens kept; throw ArgumentException("duplicate document id: ...") on a repeated id.
        throw new NotImplementedException("Not implemented: BuildIndex");

    /// <summary>searchMode "any": documents containing at least one query term.</summary>
    public static IReadOnlyList<string> MatchAny(InvertedIndex index, string query, Analyzer analyzer) =>
        // TODO: analyze the query with the same analyzer; union of postings ids, sorted.
        throw new NotImplementedException("Not implemented: MatchAny");

    /// <summary>searchMode "all": documents containing every query term. A query that analyzes to nothing matches nothing.</summary>
    public static IReadOnlyList<string> MatchAll(InvertedIndex index, string query, Analyzer analyzer) =>
        // TODO: intersection of postings ids for every distinct query term, sorted; nothing for an empty query.
        throw new NotImplementedException("Not implemented: MatchAll");
}
