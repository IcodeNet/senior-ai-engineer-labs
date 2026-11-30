using Northbank.Course;
using Xunit;

namespace Northbank.Course.Tests;

public class AnalysisTests
{
    private static InvertedIndex FaqIndex() => Analysis.BuildIndex(Corpus.Faqs.Select(f => new Document(f.Id, f.Text)), Analyzer.Standard);

    [Fact]
    public void TokenizeSplitsOnPunctuationButKeepsApostrophesInWordsAndDecimalsInNumbers()
    {
        Assert.Equal(new[] { "Error", "ERR", "4021", "retry", "then", "escalate" }, Analysis.Tokenize("Error ERR-4021: retry, then escalate!"));
        Assert.Equal(new[] { "Northbank's", "overdraft", "is", "39.9", "EAR" }, Analysis.Tokenize("Northbank's overdraft is 39.9% EAR"));
        Assert.Equal(new[] { "1,000", "cards", "2", "days" }, Analysis.Tokenize("1,000 cards, 2 days"));
        Assert.Equal(new[] { "Café", "crème" }, Analysis.Tokenize("Café crème"));
        Assert.Empty(Analysis.Tokenize("  ...  "));
    }

    [Fact]
    public void TheStandardAnalyzerLowerCasesAndByDefaultRemovesNoStopwords() =>
        Assert.Equal(new[] { new Token("the", 0), new Token("card", 1) }, Analysis.Analyze("The Card", Analyzer.Standard));

    [Fact]
    public void RemovingStopwordsKeepsTheOriginalPositionsLeavingGaps() =>
        Assert.Equal(new[] { new Token("freeze", 0), new Token("card", 2), new Token("app", 5) }, Analysis.Analyze("Freeze the card in the app", Analyzer.EnglishStop));

    [Fact]
    public void BuildIndexRecordsTermFrequencyPositionsAndDocumentLength()
    {
        var index = Analysis.BuildIndex([new("b", "Refund refund card"), new("a", "Card freeze")], Analyzer.Standard);
        Assert.Equal(2, index.DocCount);
        Assert.Equal(2, index.DocLength["a"]);
        Assert.Equal(3, index.DocLength["b"]);
        var refund = Assert.Single(index.Postings["refund"]);
        Assert.Equal(("b", 2), (refund.Id, refund.Tf));
        Assert.Equal(new[] { 0, 1 }, refund.Positions);
        Assert.Equal(new[] { "a", "b" }, index.Postings["card"].Select(p => p.Id));
        Assert.Equal(new[] { 0 }, index.Postings["card"][0].Positions);
        Assert.Equal(new[] { 2 }, index.Postings["card"][1].Positions);
        Assert.False(index.Postings.ContainsKey("Refund"), "terms are stored after analysis");
    }

    [Fact]
    public void DocumentLengthCountsIndexedTokensSoStopwordsDoNotCount() =>
        Assert.Equal(2, Analysis.BuildIndex([new("a", "the card and the app")], Analyzer.EnglishStop).DocLength["a"]);

    [Fact]
    public void DuplicateDocumentIdsAreRejected() =>
        Assert.Contains("duplicate document id: a", Assert.Throws<ArgumentException>(() => Analysis.BuildIndex([new("a", "x"), new("a", "y")], Analyzer.Standard)).Message);

    [Fact]
    public void MatchAnyIsAUnionAndMatchAllAnIntersectionOfPostings()
    {
        var index = FaqIndex();
        Assert.Equal(new[] { "faq-card-lost", "faq-refund-time" }, Analysis.MatchAny(index, "replacement refund", Analyzer.Standard));
        Assert.Empty(Analysis.MatchAll(index, "replacement refund", Analyzer.Standard));
        Assert.Equal(new[] { "faq-card-lost" }, Analysis.MatchAll(index, "Replacement CARD", Analyzer.Standard));
        Assert.Empty(Analysis.MatchAll(index, "", Analyzer.Standard));
    }

    [Fact]
    public void ExactTokensAnInvertedIndexHasNoIdeaThatRefundsAndRefundAreRelated()
    {
        var index = FaqIndex();
        Assert.Empty(Analysis.MatchAny(index, "refunds", Analyzer.Standard));
        Assert.Equal(new[] { "faq-refund-time" }, Analysis.MatchAny(index, "refund", Analyzer.Standard));
    }

    [Fact]
    public void AnAnalyzerCanKeepCaseAndStopwordsStillMatchWhateverTheirCase()
    {
        var keepCase = new Analyzer(false, ["THE"]);
        Assert.Equal(new[] { new Token("Card", 1), new Token("card", 3) }, Analysis.Analyze("The Card the card", keepCase));
        var index = Analysis.BuildIndex([new("a", "Card")], keepCase);
        Assert.Empty(Analysis.MatchAny(index, "card", keepCase));
        Assert.Equal(new[] { "a" }, Analysis.MatchAny(index, "Card", keepCase));
    }
}
