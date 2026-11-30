using Northbank.Course;
using Xunit;

namespace Northbank.Course.Tests;

public class CostsTests
{
    // Illustrative rates for the arithmetic only. They are not current prices: `npm run azure:plan` shows live list prices.
    private static readonly Rates Rates = new("USD", SearchUnitHour: 0.1m, InputPerMillion: 0.25m, OutputPerMillion: 2m);
    private static readonly VerifyResult Clean = new("sub-a", "sub-a", Groups: 0, Resources: 0, SoftDeleted: 0, Errors: false);

    [Fact]
    public void SearchCostIsUnitsTimesHoursTimesRateWhetherOrNotYouQueryIt()
    {
        Assert.Equal(new Estimate("USD", 0.8m, 0m, 0.8m), Costs.Estimate(new Plan(1, 8, 0, 0), Rates));
        Assert.Equal(1.6m, Costs.Estimate(new Plan(2, 8, 0, 0), Rates).Search);
    }

    [Fact]
    public void TokenCostIsPerMillionPricedSeparatelyForInputAndOutput()
    {
        var result = Costs.Estimate(new Plan(1, 2, 200_000, 150_000), Rates);
        Assert.Equal(0.35m, result.Tokens); // 0.05 for input + 0.30 for output
        Assert.Equal(0.55m, result.Total);
    }

    [Fact]
    public void ForgettingToShutDownDominatesTheBill()
    {
        var weekend = Costs.Estimate(new Plan(1, 64, 100_000, 150_000), Rates);
        Assert.True(weekend.Search > 10 * weekend.Tokens);
    }

    [Fact]
    public void EstimateRejectsNegativePlans()
    {
        Assert.Contains("Hours", Assert.Throws<ArgumentOutOfRangeException>(() => Costs.Estimate(new Plan(1, -1, 0, 0), Rates)).Message);
        Assert.Contains("SearchUnits", Assert.Throws<ArgumentOutOfRangeException>(() => Costs.Estimate(new Plan(-1, 1, 0, 0), Rates)).Message);
        Assert.Contains("OutputTokens", Assert.Throws<ArgumentOutOfRangeException>(() => Costs.Estimate(new Plan(1, 1, 0, -5), Rates)).Message);
    }

    [Fact]
    public void HoursWithinBudgetRoundsDownToWholeHours()
    {
        Assert.Equal(50, Costs.HoursWithinBudget(5m, 1, Rates));
        Assert.Equal(9, Costs.HoursWithinBudget(0.99m, 1, Rates));
        Assert.Contains("positive", Assert.Throws<ArgumentOutOfRangeException>(() => Costs.HoursWithinBudget(5m, 0, Rates)).Message);
    }

    [Fact]
    public void TheBannerShowsTheLeastCertainState()
    {
        Assert.Equal(Banner.None, Costs.BannerFor([]));
        Assert.Equal(Banner.Danger(BannerReason.Exists), Costs.BannerFor(["env.json"]));
        Assert.Equal(Banner.Danger(BannerReason.MayExist), Costs.BannerFor(["env.json", "resources-may-exist.json"]));
        Assert.Equal(Banner.Danger(BannerReason.Unknown), Costs.BannerFor(["env.json", "cost-status-unknown.json", "resources-may-exist.json"]));
        Assert.Equal(Banner.None, Costs.BannerFor(["README.md"]));
    }

    [Fact]
    public void OnlyACleanErrorFreeSweepOfTheRecordedSubscriptionClearsTheBanner()
    {
        Assert.True(Costs.CanClearBanner(Clean));
        Assert.False(Costs.CanClearBanner(Clean with { SoftDeleted = 1 }), "a soft-deleted account can still block names and hold quota");
        Assert.False(Costs.CanClearBanner(Clean with { Resources = 1 }));
        Assert.False(Costs.CanClearBanner(Clean with { Groups = 1 }));
        Assert.False(Costs.CanClearBanner(Clean with { Errors = true }), "a failed list is not an empty list");
        Assert.False(Costs.CanClearBanner(Clean with { SweptSubscription = "sub-b" }), "a clean sweep of another subscription proves nothing");
        Assert.False(Costs.CanClearBanner(Clean with { RecordedSubscription = null }));
    }

    [Theory]
    [InlineData("create", "create", true)]
    [InlineData("create", "create\n", true)]
    [InlineData("create", "Create", false)]
    [InlineData("create", " create", false)]
    [InlineData("create", "y", false)]
    [InlineData("create", "create\n\n", false)]
    [InlineData("rg-saiel-course", "rg-saiel-course\r\n", true)]
    public void TypedConfirmationsMatchExactly(string expected, string typed, bool result) =>
        Assert.Equal(result, Costs.Confirmed(expected, typed));

    [Fact]
    public void AnEmptyExpectedConfirmationIsAnError() =>
        Assert.Contains("empty", Assert.Throws<ArgumentException>(() => Costs.Confirmed("", "")).Message);
}
