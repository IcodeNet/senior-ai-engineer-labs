namespace Northbank.Course;

public sealed record Hit(string Id, int Score);
public sealed record Passage(string Id, string Text);
public sealed record Packed(IReadOnlyList<string> Ids, int Tokens);

public static class Retrieval
{
    /// <summary>
    /// A rough token count: about four characters per token for English text. Real tokenizers differ by model and language,
    /// so use the model's own tokenizer when the budget is tight. This is a planning estimate only.
    /// </summary>
    public static int EstimateTokens(string text) =>
        // TODO: characters / 4, rounded up.
        throw new NotImplementedException("Not implemented: EstimateTokens");

    /// <summary>Governance first: only approved answers that are in force on <paramref name="today"/> may ever reach a prompt.</summary>
    public static bool Eligible(Faq faq, DateOnly today) =>
        // TODO: Approved, EffectiveDate on or before today, and ExpiryDate (if any) on or after today.
        throw new NotImplementedException("Not implemented: Eligible");

    /// <summary>A deliberately naive retriever: score = number of distinct query words found in the title or text.</summary>
    public static IReadOnlyList<Hit> OverlapRetrieve(string query, IEnumerable<Faq> faqs, int k) =>
        // TODO: lower-case, split on anything that isn't a letter or digit, count distinct query words present in title + text; drop zero scores; sort by score then id (ordinal); keep k.
        throw new NotImplementedException("Not implemented: OverlapRetrieve");

    /// <summary>Fill the context budget in rank order; a passage that doesn't fit is skipped and smaller ones after it may still fit.</summary>
    public static Packed PackContext(IEnumerable<Passage> ranked, int budget) =>
        // TODO: walk in rank order; skip a passage whose EstimateTokens would exceed the budget, keep going.
        throw new NotImplementedException("Not implemented: PackContext");

    /// <summary>Filter, then retrieve, then pack. Filtering after retrieval would let ineligible answers crowd out eligible ones.</summary>
    public static Packed RetrieveForPrompt(string query, IEnumerable<Faq> faqs, DateOnly today, int k, int budget) =>
        // TODO: filter with Eligible first, then OverlapRetrieve, then PackContext over the hits' text.
        throw new NotImplementedException("Not implemented: RetrieveForPrompt");
}
