using System.Text.RegularExpressions;

namespace Northbank.Course;

public sealed record Hit(string Id, int Score);
public sealed record Passage(string Id, string Text);
public sealed record Packed(IReadOnlyList<string> Ids, int Tokens);

public static class Retrieval
{
    private static readonly Regex NotWord = new(@"[^\p{L}\p{N}]+", RegexOptions.CultureInvariant);

    /// <summary>
    /// A rough token count: about four characters per token for English text. Real tokenizers differ by model and language,
    /// so use the model's own tokenizer when the budget is tight. This is a planning estimate only.
    /// </summary>
    public static int EstimateTokens(string text) => (text.Length + 3) / 4;

    /// <summary>Governance first: only approved answers that are in force on <paramref name="today"/> may ever reach a prompt.</summary>
    public static bool Eligible(Faq faq, DateOnly today) =>
        faq.Status == FaqStatus.Approved && faq.EffectiveDate <= today && (faq.ExpiryDate is not { } expiry || expiry >= today);

    private static HashSet<string> Words(string text) =>
        NotWord.Split(text.ToLowerInvariant()).Where(w => w.Length > 0).ToHashSet(StringComparer.Ordinal);

    /// <summary>A deliberately naive retriever: score = number of distinct query words found in the title or text.</summary>
    public static IReadOnlyList<Hit> OverlapRetrieve(string query, IEnumerable<Faq> faqs, int k)
    {
        var wanted = Words(query);
        return faqs
            .Select(faq => new Hit(faq.Id, wanted.Count(Words($"{faq.Title} {faq.Text}").Contains)))
            .Where(hit => hit.Score > 0)
            .OrderByDescending(hit => hit.Score)
            .ThenBy(hit => hit.Id, StringComparer.Ordinal)
            .Take(k)
            .ToList();
    }

    /// <summary>Fill the context budget in rank order; a passage that doesn't fit is skipped and smaller ones after it may still fit.</summary>
    public static Packed PackContext(IEnumerable<Passage> ranked, int budget)
    {
        var ids = new List<string>();
        var tokens = 0;
        foreach (var passage in ranked)
        {
            var cost = EstimateTokens(passage.Text);
            if (tokens + cost > budget) continue;
            ids.Add(passage.Id);
            tokens += cost;
        }
        return new(ids, tokens);
    }

    /// <summary>Filter, then retrieve, then pack. Filtering after retrieval would let ineligible answers crowd out eligible ones.</summary>
    public static Packed RetrieveForPrompt(string query, IEnumerable<Faq> faqs, DateOnly today, int k, int budget)
    {
        var candidates = faqs.Where(faq => Eligible(faq, today)).ToList();
        var byId = candidates.ToDictionary(faq => faq.Id);
        var hits = OverlapRetrieve(query, candidates, k);
        return PackContext(hits.Select(hit => new Passage(hit.Id, byId[hit.Id].Text)), budget);
    }
}
