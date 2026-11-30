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
        // TODO: extract major.minor[.patch] from text such as "v22.13.0" or "git version 2.47.1"; throw FormatException("Not a version: ...") otherwise.
        throw new NotImplementedException("Not implemented: ParseVersion");
    }

    public static bool AtLeast(ToolVersion version, ToolVersion minimum) =>
        // TODO: compare major, minor and patch in order (ToolVersion.CompareTo does it).
        throw new NotImplementedException("Not implemented: AtLeast");

    private static ToolVersion? TryParse(string? text)
    {
        if (string.IsNullOrEmpty(text)) return null;
        try { return ParseVersion(text); } catch (FormatException) { return null; }
    }

    public static Report Evaluate(Facts facts)
    {
        // TODO: one check each, in order: node (fail below MinimumNode or unparsable), npm (fail if null), dotnet (fail below MinimumDotnet or missing), git (fail if null), engine (fail if null and point at `npm run setup`, warn if it differs from the pin, else pass), azure-cli (warn if null), cost (warn naming "Shut down Azure" then "Verify cost is zero" when any CostMarkers file is present). Ready = no fail; Billable = any marker.
        throw new NotImplementedException("Not implemented: Evaluate");
    }

    public static string Summary(Report report)
    {
        // TODO: one line per check, "<✔|!|✖> <id>: <message>", then "Ready for the offline modules." or "Not ready: fix the ✖ items first.".
        throw new NotImplementedException("Not implemented: Summary");
    }
}
