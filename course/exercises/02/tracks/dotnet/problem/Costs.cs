namespace Northbank.Course;

/// <summary>
/// Rates are always supplied by the caller (in the course, `azure:plan` reads them from the public Azure Retail Prices API).
/// Nothing here hard-codes a price: prices change by region, currency, agreement and date. Money is <see cref="decimal"/>.
/// </summary>
/// <param name="SearchUnitHour">Price of one search unit for one hour on the chosen dedicated tier.</param>
/// <param name="InputPerMillion">Price per million input tokens for the chat model.</param>
/// <param name="OutputPerMillion">Price per million output tokens for the chat model.</param>
public sealed record Rates(string Currency, decimal SearchUnitHour, decimal InputPerMillion, decimal OutputPerMillion);

/// <param name="SearchUnits">Replicas × partitions. Basic with one replica and one partition is 1.</param>
/// <param name="Hours">Hours between set-up and a verified shutdown. Billing runs while the service exists, used or not.</param>
public sealed record Plan(int SearchUnits, decimal Hours, long InputTokens, long OutputTokens);

public sealed record Estimate(string Currency, decimal Search, decimal Tokens, decimal Total);

public enum BannerLevel { None, Danger }
public enum BannerReason { Unknown, MayExist, Exists }

/// <summary>The cost banner: no reason when there is nothing to warn about.</summary>
public sealed record Banner(BannerLevel Level, BannerReason? Reason = null)
{
    public static readonly Banner None = new(BannerLevel.None);
    public static Banner Danger(BannerReason reason) => new(BannerLevel.Danger, reason);
}

/// <param name="SweptSubscription">The subscription the sweep covered.</param>
/// <param name="RecordedSubscription">The subscription recorded at set-up.</param>
/// <param name="Groups">Course-tagged resource groups the sweep found.</param>
/// <param name="Resources">Course-tagged resources the sweep found.</param>
/// <param name="SoftDeleted">Soft-deleted accounts the sweep found.</param>
/// <param name="Errors">True when any list call failed, for example because of a sign-in or permission error.</param>
public sealed record VerifyResult(string? SweptSubscription, string? RecordedSubscription, int Groups, int Resources, int SoftDeleted, bool Errors);

public static class Costs
{
    public static Estimate Estimate(Plan plan, Rates rates)
    {
        // TODO: refuse a negative SearchUnits, Hours, InputTokens or OutputTokens (ArgumentOutOfRangeException naming the field). Search = units × hours × SearchUnitHour; tokens = (input × InputPerMillion + output × OutputPerMillion) / 1,000,000; round each and the total to 2 places.
        throw new NotImplementedException("Not implemented: Estimate");
    }

    /// <summary>Hours a dedicated service can exist before its search cost alone passes the budget.</summary>
    public static int HoursWithinBudget(decimal budget, int searchUnits, Rates rates)
    {
        // TODO: refuse non-positive searchUnits or SearchUnitHour ("must be positive"); return the whole hours budget / (units × SearchUnitHour), rounded down.
        throw new NotImplementedException("Not implemented: HoursWithinBudget");
    }

    /// <summary>"Unknown" outranks "may exist", which outranks "exists": the banner shows the least certain state.</summary>
    public static Banner BannerFor(IReadOnlyCollection<string> files)
    {
        // TODO: cost-status-unknown.json → Unknown, else resources-may-exist.json → MayExist, else env.json → Exists, else Banner.None.
        throw new NotImplementedException("Not implemented: BannerFor");
    }

    /// <summary>Only a clean sweep of the recorded subscription may clear the banner. Anything else keeps it.</summary>
    public static bool CanClearBanner(VerifyResult result)
    {
        // TODO: false on errors, a missing swept or recorded subscription, or different subscriptions; true only when no groups, resources or soft-deleted accounts remain.
        throw new NotImplementedException("Not implemented: CanClearBanner");
    }

    /// <summary>A typed confirmation must match exactly: no trimming of inner text, no case folding, one trailing newline allowed.</summary>
    public static bool Confirmed(string expected, string typed)
    {
        // TODO: refuse an empty expected text (ArgumentException "empty"); allow one trailing \n or \r\n, then compare ordinally with no trimming or case folding.
        throw new NotImplementedException("Not implemented: Confirmed");
    }
}
