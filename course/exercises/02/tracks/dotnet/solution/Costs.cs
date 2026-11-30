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
    private static decimal RoundMoney(decimal value) => Math.Round(value, 2, MidpointRounding.AwayFromZero);

    public static Estimate Estimate(Plan plan, Rates rates)
    {
        if (plan.SearchUnits < 0) throw new ArgumentOutOfRangeException(nameof(plan), "invalid plan: SearchUnits must be a non-negative number");
        if (plan.Hours < 0) throw new ArgumentOutOfRangeException(nameof(plan), "invalid plan: Hours must be a non-negative number");
        if (plan.InputTokens < 0) throw new ArgumentOutOfRangeException(nameof(plan), "invalid plan: InputTokens must be a non-negative number");
        if (plan.OutputTokens < 0) throw new ArgumentOutOfRangeException(nameof(plan), "invalid plan: OutputTokens must be a non-negative number");
        var search = plan.SearchUnits * plan.Hours * rates.SearchUnitHour;
        var tokens = (plan.InputTokens * rates.InputPerMillion + plan.OutputTokens * rates.OutputPerMillion) / 1_000_000m;
        return new(rates.Currency, RoundMoney(search), RoundMoney(tokens), RoundMoney(search + tokens));
    }

    /// <summary>Hours a dedicated service can exist before its search cost alone passes the budget.</summary>
    public static int HoursWithinBudget(decimal budget, int searchUnits, Rates rates)
    {
        if (searchUnits <= 0 || rates.SearchUnitHour <= 0) throw new ArgumentOutOfRangeException(nameof(searchUnits), "searchUnits and SearchUnitHour must be positive");
        return (int)Math.Floor(budget / (searchUnits * rates.SearchUnitHour));
    }

    /// <summary>"Unknown" outranks "may exist", which outranks "exists": the banner shows the least certain state.</summary>
    public static Banner BannerFor(IReadOnlyCollection<string> files)
    {
        if (files.Contains("cost-status-unknown.json")) return Banner.Danger(BannerReason.Unknown);
        if (files.Contains("resources-may-exist.json")) return Banner.Danger(BannerReason.MayExist);
        if (files.Contains("env.json")) return Banner.Danger(BannerReason.Exists);
        return Banner.None;
    }

    /// <summary>Only a clean sweep of the recorded subscription may clear the banner. Anything else keeps it.</summary>
    public static bool CanClearBanner(VerifyResult result)
    {
        if (result.Errors) return false;
        if (string.IsNullOrEmpty(result.SweptSubscription) || string.IsNullOrEmpty(result.RecordedSubscription)) return false;
        if (result.SweptSubscription != result.RecordedSubscription) return false;
        return result is { Groups: 0, Resources: 0, SoftDeleted: 0 };
    }

    /// <summary>A typed confirmation must match exactly: no trimming of inner text, no case folding, one trailing newline allowed.</summary>
    public static bool Confirmed(string expected, string typed)
    {
        if (string.IsNullOrEmpty(expected)) throw new ArgumentException("expected confirmation text is empty", nameof(expected));
        var text = typed.EndsWith("\r\n", StringComparison.Ordinal) ? typed[..^2] : typed.EndsWith('\n') ? typed[..^1] : typed;
        return string.Equals(text, expected, StringComparison.Ordinal);
    }
}
