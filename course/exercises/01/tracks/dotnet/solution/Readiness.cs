using System.Text.RegularExpressions;

namespace Northbank.Course;

/// <summary>A major.minor.patch version, compared numerically.</summary>
public readonly record struct ToolVersion(int Major, int Minor, int Patch) : IComparable<ToolVersion>
{
    public int CompareTo(ToolVersion other) =>
        Major != other.Major ? Major.CompareTo(other.Major) : Minor != other.Minor ? Minor.CompareTo(other.Minor) : Patch.CompareTo(other.Patch);

    public override string ToString() => $"{Major}.{Minor}.{Patch}";
}

/// <summary>
/// What the doctor observed on this machine. Collecting the facts is separated from judging them, so the judgement is testable.
/// </summary>
/// <param name="Node">`node --version`, for example "v22.13.0". The workshop engine runs on Node.js in every track.</param>
/// <param name="Npm">`npm --version`, or null when npm is not on the PATH.</param>
/// <param name="Dotnet">`dotnet --version`, for example "10.0.100", or null when the .NET SDK is not on the PATH.</param>
/// <param name="Git">`git --version` output such as "git version 2.47.1", or null.</param>
/// <param name="EngineCommit">Commit of the engine checkout in `.icode/engine`, or null when setup has not run.</param>
/// <param name="PinnedCommit">Commit pinned in `icode/engine.json`.</param>
/// <param name="AzureCli">The "azure-cli" value of `az version`, or null. Only Module 3 onwards needs it.</param>
/// <param name="AzureMarkers">Names of the files present in `course/.azure/`.</param>
public sealed record Facts(
    string Node,
    string? Npm,
    string? Dotnet,
    string? Git,
    string? EngineCommit,
    string PinnedCommit,
    string? AzureCli,
    IReadOnlyList<string> AzureMarkers);

public enum Status { Pass, Warn, Fail }

public sealed record Check(string Id, Status Status, string Message);

/// <param name="Ready">True when no check failed. Warnings do not block the offline modules.</param>
/// <param name="Billable">True when a marker says paid Azure resources exist, may exist, or cannot be ruled out.</param>
public sealed record Report(bool Ready, bool Billable, IReadOnlyList<Check> Checks);

public static class Readiness
{
    public static readonly ToolVersion MinimumNode = new(22, 13, 0);
    public static readonly ToolVersion MinimumDotnet = new(10, 0, 0);
    public static readonly IReadOnlyList<string> CostMarkers = ["env.json", "resources-may-exist.json", "cost-status-unknown.json"];

    private static readonly Regex VersionPattern = new(@"(\d+)\.(\d+)(?:\.(\d+))?", RegexOptions.CultureInvariant);

    public static ToolVersion ParseVersion(string text)
    {
        var match = VersionPattern.Match(text);
        if (!match.Success) throw new FormatException($"Not a version: {text}");
        return new(int.Parse(match.Groups[1].Value), int.Parse(match.Groups[2].Value), match.Groups[3].Success ? int.Parse(match.Groups[3].Value) : 0);
    }

    public static bool AtLeast(ToolVersion version, ToolVersion minimum) => version.CompareTo(minimum) >= 0;

    /// <summary>The first seven characters of a commit, or all of it when it is shorter.</summary>
    private static string Short(string commit) => commit.Length > 7 ? commit[..7] : commit;

    private static ToolVersion? TryParse(string? text)
    {
        if (string.IsNullOrEmpty(text)) return null;
        try { return ParseVersion(text); } catch (FormatException) { return null; }
    }

    public static Report Evaluate(Facts facts)
    {
        var checks = new List<Check>();
        var node = TryParse(facts.Node);
        checks.Add(node is { } n && AtLeast(n, MinimumNode)
            ? new("node", Status.Pass, $"Node.js {n}")
            : new("node", Status.Fail, $"Node.js {MinimumNode} or later is required to run the workshop (found {(string.IsNullOrEmpty(facts.Node) ? "nothing" : facts.Node)})"));
        checks.Add(facts.Npm is { } npm
            ? new("npm", Status.Pass, $"npm {npm}")
            : new("npm", Status.Fail, "npm is not on the PATH; install Node.js with npm"));
        var dotnet = TryParse(facts.Dotnet);
        checks.Add(dotnet is { } d && AtLeast(d, MinimumDotnet)
            ? new("dotnet", Status.Pass, $".NET SDK {d}")
            : new("dotnet", Status.Fail, $".NET SDK {MinimumDotnet.Major} or later is required for this track (found {facts.Dotnet ?? "nothing"})"));
        checks.Add(facts.Git is { } git
            ? new("git", Status.Pass, git)
            : new("git", Status.Fail, "git is not on the PATH; setup clones the engine with git"));
        if (facts.EngineCommit is null)
            checks.Add(new("engine", Status.Fail, "Engine not installed: run `npm run setup`"));
        else if (facts.EngineCommit != facts.PinnedCommit)
            checks.Add(new("engine", Status.Warn, $"Engine {Short(facts.EngineCommit)} differs from the pinned {Short(facts.PinnedCommit)}; fine for a local ICODE_ENGINE_DIR, otherwise run `npm run setup`"));
        else
            checks.Add(new("engine", Status.Pass, $"Engine pinned at {Short(facts.PinnedCommit)}"));
        checks.Add(facts.AzureCli is { } az
            ? new("azure-cli", Status.Pass, $"Azure CLI {az}")
            : new("azure-cli", Status.Warn, "Azure CLI not found; you need it only from Module 3, the first paid step"));
        var markers = CostMarkers.Where(facts.AzureMarkers.Contains).ToList();
        checks.Add(markers.Count == 0
            ? new("cost", Status.Pass, "No course Azure resources are recorded")
            : new("cost", Status.Warn, $"Paid Azure resources may exist ({string.Join(", ", markers)}): run \"Shut down Azure\", then \"Verify cost is zero\""));
        return new(checks.All(c => c.Status != Status.Fail), markers.Count > 0, checks);
    }

    public static string Summary(Report report)
    {
        static string Symbol(Status status) => status switch { Status.Pass => "✔", Status.Warn => "!", _ => "✖" };
        var lines = report.Checks.Select(c => $"{Symbol(c.Status)} {c.Id}: {c.Message}").ToList();
        lines.Add(report.Ready ? "Ready for the offline modules." : "Not ready: fix the ✖ items first.");
        return string.Join("\n", lines);
    }
}
