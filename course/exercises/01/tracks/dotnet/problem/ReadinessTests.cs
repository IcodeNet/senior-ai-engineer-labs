using Northbank.Course;
using Xunit;

namespace Northbank.Course.Tests;

public class ReadinessTests
{
    private const string Pin = "c4099e4f2e43805cd1cc1797960fbb72bc006bd3";
    private static readonly Facts Healthy = new(
        Node: "v22.13.0", Npm: "10.9.2", Dotnet: "10.0.100", Git: "git version 2.47.1",
        EngineCommit: Pin, PinnedCommit: Pin, AzureCli: "2.67.0", AzureMarkers: []);

    private static Status? StatusOf(Facts facts, string id) => Readiness.Evaluate(facts).Checks.FirstOrDefault(c => c.Id == id)?.Status;

    [Fact]
    public void ParseVersionReadsNodeDotnetAndGitVersionStrings()
    {
        Assert.Equal(new ToolVersion(22, 13, 0), Readiness.ParseVersion("v22.13.0"));
        Assert.Equal(new ToolVersion(2, 47, 1), Readiness.ParseVersion("git version 2.47.1"));
        Assert.Equal(new ToolVersion(10, 0, 100), Readiness.ParseVersion("10.0.100"));
        Assert.Equal(new ToolVersion(24, 1, 0), Readiness.ParseVersion("24.1"));
        var error = Assert.Throws<FormatException>(() => Readiness.ParseVersion("not installed"));
        Assert.Contains("Not a version", error.Message);
    }

    [Fact]
    public void AtLeastComparesNumericallyNotAsText()
    {
        Assert.True(Readiness.AtLeast(new(22, 13, 0), new(22, 13, 0)));
        Assert.False(Readiness.AtLeast(new(22, 9, 9), new(22, 13, 0)));
        Assert.True(Readiness.AtLeast(new(23, 0, 0), new(22, 13, 0)));
        Assert.False(Readiness.AtLeast(new(9, 0, 100), new(10, 0, 0)));
    }

    [Fact]
    public void AHealthyMachineIsReadyNotBillableAndEveryCheckPasses()
    {
        var report = Readiness.Evaluate(Healthy);
        Assert.True(report.Ready);
        Assert.False(report.Billable);
        Assert.Equal(["node", "npm", "dotnet", "git", "engine", "azure-cli", "cost"], report.Checks.Select(c => c.Id));
        Assert.All(report.Checks, c => Assert.Equal(Status.Pass, c.Status));
    }

    [Fact]
    public void AnOldToolchainOrMissingNpmDotnetOrGitFailTheCheck()
    {
        Assert.Equal(Status.Fail, StatusOf(Healthy with { Node = "v22.12.0" }, "node"));
        Assert.Equal(Status.Fail, StatusOf(Healthy with { Node = "" }, "node"));
        Assert.Equal(Status.Fail, StatusOf(Healthy with { Npm = null }, "npm"));
        Assert.Equal(Status.Fail, StatusOf(Healthy with { Dotnet = null }, "dotnet"));
        Assert.Equal(Status.Fail, StatusOf(Healthy with { Dotnet = "9.0.100" }, "dotnet"));
        Assert.Equal(Status.Pass, StatusOf(Healthy with { Dotnet = "11.0.100" }, "dotnet"));
        Assert.Equal(Status.Fail, StatusOf(Healthy with { Git = null }, "git"));
        Assert.False(Readiness.Evaluate(Healthy with { Git = null }).Ready);
    }

    [Fact]
    public void AMissingEngineFailsAndPointsAtSetupADifferentEngineOnlyWarns()
    {
        var missing = Readiness.Evaluate(Healthy with { EngineCommit = null }).Checks.Single(c => c.Id == "engine");
        Assert.Equal(Status.Fail, missing.Status);
        Assert.Contains("npm run setup", missing.Message);
        Assert.Equal(Status.Warn, StatusOf(Healthy with { EngineCommit = "0123456789abcdef" }, "engine"));
    }

    [Fact]
    public void ShortCommitsAreShownWhole()
    {
        var engine = Readiness.Evaluate(Healthy with { EngineCommit = "abc", PinnedCommit = "def" }).Checks.Single(c => c.Id == "engine");
        Assert.Equal(Status.Warn, engine.Status);
        Assert.Contains("Engine abc differs from the pinned def", engine.Message);
        Assert.Contains("Engine pinned at abc", Readiness.Evaluate(Healthy with { EngineCommit = "abc", PinnedCommit = "abc" }).Checks.Single(c => c.Id == "engine").Message);
    }

    [Fact]
    public void NoAzureCliIsAWarningBecauseTheOfflineModulesDoNotNeedIt()
    {
        Assert.Equal(Status.Warn, StatusOf(Healthy with { AzureCli = null }, "azure-cli"));
        Assert.True(Readiness.Evaluate(Healthy with { AzureCli = null }).Ready);
    }

    [Theory]
    [InlineData("env.json")]
    [InlineData("resources-may-exist.json")]
    [InlineData("cost-status-unknown.json")]
    public void AnyCostMarkerMakesTheReportBillableAndNamesTheShutdownActions(string marker)
    {
        var report = Readiness.Evaluate(Healthy with { AzureMarkers = [marker] });
        Assert.True(report.Billable);
        var cost = report.Checks.Single(c => c.Id == "cost");
        Assert.Equal(Status.Warn, cost.Status);
        Assert.Matches(@"Shut down Azure[\s\S]*Verify cost is zero", cost.Message);
    }

    [Fact]
    public void UnrelatedFilesAreNotMarkers() =>
        Assert.False(Readiness.Evaluate(Healthy with { AzureMarkers = ["notes.txt"] }).Billable);

    [Fact]
    public void SummaryPrintsOneLinePerCheckAndAVerdict()
    {
        var text = Readiness.Summary(Readiness.Evaluate(Healthy with { Npm = null }));
        Assert.Equal(8, text.Split('\n').Length);
        Assert.Matches(@"(?m)^✔ node: Node\.js 22\.13\.0$", text);
        Assert.Matches("(?m)^✖ npm: ", text);
        Assert.Contains("Not ready", text);
    }
}
