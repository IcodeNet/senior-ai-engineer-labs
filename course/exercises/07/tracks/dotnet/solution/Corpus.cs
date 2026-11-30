// Synthetic Northbank Support FAQ content. Northbank is fictional; nothing here is real policy or advice.
namespace Northbank.Course;

public enum FaqStatus { Draft, Approved, Retired }

/// <param name="EffectiveDate">The date from which the answer applies.</param>
/// <param name="ExpiryDate">The date after which the answer must no longer be used, if any.</param>
public sealed record Faq(string Id, string Title, string Text, FaqStatus Status, DateOnly EffectiveDate, DateOnly? ExpiryDate = null);

public static class Corpus
{
    public static readonly IReadOnlyList<Faq> Faqs =
    [
        new("faq-card-lost", "Lost or stolen card",
            "Freeze your card in the app straight away, then order a replacement. A replacement card arrives in 3 to 5 working days.",
            FaqStatus.Approved, new(2026, 1, 1)),
        new("faq-refund-time", "How long does a card refund take",
            "A refund from a retailer usually reaches your account within 5 working days of the retailer processing it.",
            FaqStatus.Approved, new(2026, 3, 1)),
        new("faq-overdraft-fee", "Overdraft fees",
            "Arranged overdrafts cost 39.9% EAR. There is no fee for an unarranged overdraft because we decline the payment.",
            FaqStatus.Approved, new(2026, 2, 1), new(2026, 12, 31)),
        new("faq-overdraft-fee-2027", "Overdraft fees from 2027",
            "From 1 January 2027 arranged overdrafts cost 35.9% EAR.",
            FaqStatus.Approved, new(2027, 1, 1)),
        new("faq-fx-fee-draft", "Foreign transaction fees",
            "DRAFT: we are considering removing the 2.75% foreign transaction fee on debit cards.",
            FaqStatus.Draft, new(2026, 6, 1)),
        new("faq-cheque-retired", "Paying in a cheque by post",
            "Send cheques to our Leeds processing centre with a paying-in slip.",
            FaqStatus.Retired, new(2019, 1, 1)),
    ];
}
