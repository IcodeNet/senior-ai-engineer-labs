using Northbank.Course;
using Xunit;

namespace Northbank.Course.Tests;

public class RetrievalTests
{
    private static readonly DateOnly Today = new(2026, 11, 28);
    private static Faq Faq(string id) => Corpus.Faqs.Single(f => f.Id == id);

    [Fact]
    public void EstimateTokensIsAFourCharactersPerTokenPlanningEstimateRoundedUp()
    {
        Assert.Equal(0, Retrieval.EstimateTokens(""));
        Assert.Equal(1, Retrieval.EstimateTokens("abcd"));
        Assert.Equal(2, Retrieval.EstimateTokens("abcde"));
    }

    [Fact]
    public void OnlyApprovedAnswersInForceTodayAreEligible()
    {
        Assert.True(Retrieval.Eligible(Faq("faq-card-lost"), Today));
        Assert.False(Retrieval.Eligible(Faq("faq-fx-fee-draft"), Today), "drafts never reach the model");
        Assert.False(Retrieval.Eligible(Faq("faq-cheque-retired"), Today), "retired answers never reach the model");
        Assert.False(Retrieval.Eligible(Faq("faq-overdraft-fee-2027"), Today), "not in force yet");
        Assert.False(Retrieval.Eligible(Faq("faq-overdraft-fee"), new(2027, 1, 2)), "expired");
        Assert.True(Retrieval.Eligible(Faq("faq-overdraft-fee"), new(2026, 12, 31)), "the expiry date itself is still in force");
        Assert.True(Retrieval.Eligible(Faq("faq-refund-time"), new(2026, 3, 1)), "the effective date itself is in force");
    }

    [Fact]
    public void OverlapRetrieveCountsDistinctQueryWordsHighestFirstTiesById()
    {
        var hits = Retrieval.OverlapRetrieve("how long does a card refund take", Corpus.Faqs, 3);
        Assert.Equal("faq-refund-time", hits[0].Id);
        Assert.True(hits.Zip(hits.Skip(1)).All(pair => pair.Second.Score <= pair.First.Score));
        Assert.Equal(new[] { "faq-overdraft-fee", "faq-overdraft-fee-2027" }, Retrieval.OverlapRetrieve("overdraft overdraft", Corpus.Faqs, 5).Select(h => h.Id));
    }

    [Fact]
    public void ANaiveWordMatchMissesParaphrases() =>
        Assert.DoesNotContain("faq-refund-time", Retrieval.OverlapRetrieve("when do I get my money back", Corpus.Faqs, 5).Select(h => h.Id));

    [Fact]
    public void PackContextFillsTheBudgetInRankOrderAndSkipsPassagesThatDoNotFit()
    {
        Passage[] ranked =
        [
            new("a", new string('x', 40)), // 10 tokens
            new("b", new string('x', 80)), // 20 tokens: doesn't fit after a
            new("c", new string('x', 20)), // 5 tokens
        ];
        var fits = Retrieval.PackContext(ranked, 16);
        Assert.Equal(new[] { "a", "c" }, fits.Ids);
        Assert.Equal(15, fits.Tokens);
        var small = Retrieval.PackContext(ranked, 9);
        Assert.Equal(new[] { "c" }, small.Ids);
        Assert.Equal(5, small.Tokens);
        var empty = Retrieval.PackContext([], 100);
        Assert.Empty(empty.Ids);
        Assert.Equal(0, empty.Tokens);
    }

    [Fact]
    public void TheWholeCorpusDoesNotFitASmallBudgetSoSomethingHasToChoose() =>
        Assert.True(Retrieval.PackContext(Corpus.Faqs.Select(f => new Passage(f.Id, f.Text)), 60).Ids.Count < Corpus.Faqs.Count);

    [Fact]
    public void RetrieveForPromptFiltersBeforeRetrievingSoADraftCanNeverBeSelected()
    {
        Assert.DoesNotContain("faq-fx-fee-draft", Retrieval.RetrieveForPrompt("foreign transaction fee debit cards", Corpus.Faqs, Today, 5, 500).Ids);
        Assert.Equal(new[] { "faq-overdraft-fee" }, Retrieval.RetrieveForPrompt("overdraft fees", Corpus.Faqs, Today, 1, 500).Ids);
    }
}
