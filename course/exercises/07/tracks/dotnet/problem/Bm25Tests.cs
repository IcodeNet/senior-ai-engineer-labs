using Northbank.Course;
using Xunit;

namespace Northbank.Course.Tests;

public class Bm25Tests
{
    private static void Close(double expected, double actual) =>
        Assert.True(Math.Abs(actual - expected) < 1e-6, $"expected {expected}, got {actual}");

    // The hand-worked example in the lesson: N = 3, average length 3.
    private static readonly InvertedIndex Worked = Analysis.BuildIndex(
        [new("d1", "card refund"), new("d2", "refund refund delay"), new("d3", "card freeze app now")],
        Analyzer.Standard);

    [Fact]
    public void IdfIsLnOfOnePlusNMinusDfPlusHalfOverDfPlusHalf()
    {
        Close(Math.Log(1.6), Ranking.Idf(3, 2));
        Close(0.470004, Ranking.Idf(3, 2));
        Assert.True(Ranking.Idf(3, 3) > 0, "a term in every document still has a small positive idf");
        Assert.True(Ranking.Idf(1000, 1) > Ranking.Idf(1000, 100), "rarer terms weigh more");
        Assert.Contains("df must be between 0 and 3", Assert.Throws<ArgumentOutOfRangeException>(() => Ranking.Idf(3, 4)).Message);
    }

    [Fact]
    public void TermWeightMatchesTheHandWorkedValues()
    {
        var i = Math.Log(1.6);
        Close(0.544215, Ranking.TermWeight(1, 2, 3, i));
        Close(0.646255, Ranking.TermWeight(2, 3, 3, i));
        Close(0.413604, Ranking.TermWeight(1, 4, 3, i));
        Assert.Equal(0, Ranking.TermWeight(0, 3, 3, i));
    }

    [Fact]
    public void K1ControlsSaturationWithK1ZeroTheTenthMentionAddsNothing()
    {
        Assert.Equal(Ranking.TermWeight(1, 3, 3, 1, 0), Ranking.TermWeight(10, 3, 3, 1, 0));
        Assert.True(Ranking.TermWeight(10, 3, 3, 1) < 10 * Ranking.TermWeight(1, 3, 3, 1), "with k1 = 1.2 ten mentions are worth far less than ten times one");
    }

    [Fact]
    public void BControlsLengthNormalisationWithBZeroLengthDoesNotMatter()
    {
        Assert.Equal(Ranking.TermWeight(1, 40, 3, 1, 1.2, 0), Ranking.TermWeight(1, 2, 3, 1, 1.2, 0));
        Assert.True(Ranking.TermWeight(1, 2, 3, 1) > Ranking.TermWeight(1, 40, 3, 1));
    }

    [Fact]
    public void SearchReproducesTheHandWorkedRankingForCardRefund()
    {
        var results = Ranking.Bm25(Worked, "card refund", Analyzer.Standard);
        Assert.Equal(new[] { "d1", "d2", "d3" }, results.Select(r => r.Id));
        Close(1.08843, results[0].Score);
        Close(0.646255, results[1].Score);
        Close(0.413604, results[2].Score);
    }

    [Fact]
    public void ExplainBreaksAScoreDownByTerm()
    {
        var parts = Ranking.Explain(Worked, "card refund", "d1", Analyzer.Standard);
        Assert.Equal(new[] { ("card", 1, 2), ("refund", 1, 2) }, parts.Select(p => (p.Term, p.Tf, p.Df)));
        Close(1.08843, parts.Sum(p => p.Weight));
        Assert.Equal(0, Ranking.Explain(Worked, "card refund", "d2", Analyzer.Standard)[0].Weight);
    }

    [Fact]
    public void RepeatingAQueryWordDoesNotDoubleItsWeightAndUnmatchedDocumentsAreNotReturned()
    {
        Assert.Equal(Ranking.Bm25(Worked, "refund", Analyzer.Standard), Ranking.Bm25(Worked, "refund refund", Analyzer.Standard));
        Assert.Empty(Ranking.Bm25(Worked, "pension", Analyzer.Standard));
    }

    [Fact]
    public void OnTheNorthbankFaqARareTermDecides()
    {
        var index = Analysis.BuildIndex(Corpus.Faqs.Select(f => new Document(f.Id, $"{f.Title} {f.Text}")), Analyzer.Standard);
        Assert.Equal("faq-card-lost", Ranking.Bm25(index, "card replacement", Analyzer.Standard, new(Top: 1))[0].Id);
        Assert.Equal(2, Ranking.Bm25(index, "card", Analyzer.Standard, new(Top: 10)).Count);
        Assert.Single(Ranking.Bm25(index, "card", Analyzer.Standard, new(Top: 1)));
    }

    [Fact]
    public void EqualScoresAreOrderedByIdSoResultsAreStable()
    {
        var twins = Analysis.BuildIndex([new("b", "refund card"), new("a", "card refund"), new("c", "delay")], Analyzer.Standard);
        var results = Ranking.Bm25(twins, "refund", Analyzer.Standard);
        Assert.Equal(results[0].Score, results[1].Score);
        Assert.Equal(new[] { "a", "b" }, results.Select(r => r.Id));
    }
}
