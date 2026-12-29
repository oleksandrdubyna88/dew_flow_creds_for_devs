using System.Net;
using System.Text.Json;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// <c>/api/org/backup/*</c> over the wire: who may press these, and what each answer says.
/// </summary>
/// <remarks>
/// <para>The backup key opens every vault the server holds and the download is a copy of all of them,
/// so the gate is the first thing asserted on every route — a developer reading this surface would be
/// a developer reading the company.</para>
/// <para>And the one rule 8 asks for: a status read after a restart must show the terminal state,
/// never the in-flight one. That is asserted here rather than only in the runner's own suite, because
/// what the page reads is this route.</para>
/// </remarks>
[Collection(ServerCollection.Name)]
public sealed class BackupEndpointTests
{
    private static string Alice => $"alice@{VaultServer.Domain}";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task ADeveloperIsRefusedOnEveryBackupRoute()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        (await Corp.SetMemberAsync(cto, Alice, role: MemberRole.Dev)).StatusCode.Should().Be(HttpStatusCode.OK);
        using var alice = server.ClientFor(Alice);

        (await alice.GetAsync("/api/org/backup/status", Ct)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await alice.GetAsync("/api/org/backup/targets", Ct)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await alice.GetAsync("/api/org/backup/archive", Ct)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await alice.PostAsync("/api/org/backup/run", null, Ct)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await alice.PostAsync("/api/org/backup/key", null, Ct)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await alice.PostAsync("/api/org/backup/key/rotate", null, Ct)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await Corp.PutJsonAsync(alice, "/api/org/backup/settings", """{"scheduleHourUtc":3,"retentionDays":30}"""))
            .StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task MintingHandsOverTheWordsOnceAndTheStatusThenSaysReady()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);

        var minted = await Corp.BodyAsync(await cto.PostAsync("/api/org/backup/key", null, Ct));

        minted.GetProperty("key").GetString().Should().StartWith("BK1-");
        minted.GetProperty("entropyBits").GetDouble().Should().Be(150);
        (await StatusAsync(cto)).GetProperty("keyState").GetString()
            .Should().Be(nameof(BackupKeyLookup.Ready), "delivering the words IS the acknowledgement");
    }

    [Fact]
    public async Task RunningTakesAnArchiveAndTheStatusSaysSoAfterwards()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        (await cto.PostAsync("/api/org/backup/key", null, Ct)).StatusCode.Should().Be(HttpStatusCode.OK);

        (await cto.PostAsync("/api/org/backup/run", null, Ct)).StatusCode.Should().Be(HttpStatusCode.Accepted);

        await RunSettles(server, result => result == BackupRunResults.Succeeded, "the detached run finished and said so");
        var status = await StatusAsync(cto);
        status.GetProperty("localArchiveName").GetString().Should().StartWith("cred-vault-").And.EndWith(".cvbk");
        status.GetProperty("localArchiveBytes").GetInt64().Should().BeGreaterThan(0);
        status.GetProperty("running").GetBoolean().Should().BeFalse();
        status.GetProperty("lastSuccessAt").GetInt64().Should().BeGreaterThanOrEqualTo(
            status.GetProperty("lastRunAt").GetInt64(), "an ok run is the last success, stamped when it finished");
        Corp.Rows(server, OrgEventKinds.BackupTaken).Should().ContainSingle();
    }

    [Fact]
    public async Task DownloadingStreamsTheArchiveWithALengthAndAFileName()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        (await cto.PostAsync("/api/org/backup/key", null, Ct)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await cto.PostAsync("/api/org/backup/run", null, Ct)).StatusCode.Should().Be(HttpStatusCode.Accepted);
        await RunSettles(server, result => result == BackupRunResults.Succeeded, "the run finished");

        var response = await cto.GetAsync("/api/org/backup/archive", Ct);

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Content.Headers.ContentLength.Should().BeGreaterThan(0);
        response.Content.Headers.ContentDisposition!.FileName.Should().Contain("cred-vault-");
        var bytes = await response.Content.ReadAsByteArrayAsync(Ct);
        bytes.Length.Should().Be((int)response.Content.Headers.ContentLength!.Value);
        System.Text.Encoding.ASCII.GetString(bytes, 0, 4).Should().Be("CVBK", "it is the archive itself");
    }

    [Fact]
    public async Task AStatusReadAfterARestartShowsTheTerminalStateAndNeverTheSpinner()
    {
        // Rule 8, on the route the page actually reads. The in-flight status is written to disk on
        // purpose, and the sweep at startup is what stops it outliving the process that wrote it.
        using var first = Corp.Server();
        using (var cto = first.ClientFor(Corp.Cto))
        {
            (await cto.PostAsync("/api/org/backup/key", null, Ct)).StatusCode.Should().Be(HttpStatusCode.OK);
            // Stamped TODAY, which is what an interrupted run's status actually looks like — and it also
            // keeps the restarted server's scheduler quiet, so what this test observes is the sweep
            // rather than a fresh nightly run. The first attempt used a 2023 stamp and watched the
            // scheduler correctly decide the day's backup was still owed, which is a different fact.
            //
            // The instant comes from TimeProvider rather than DateTimeOffset.UtcNow: the same clock the
            // server takes its own from, per utc-timestamps.md. It cannot be a FROZEN one here, because
            // "today" is the day the running server is in and that is the fact this fixture depends on.
            await Store(first).WriteStatusAsync(
                new BackupStatus(
                    TimeProvider.System.GetUtcNow().ToUnixTimeMilliseconds(),
                    BackupRunResults.InProgress,
                    string.Empty,
                    0,
                    [],
                    0),
                Ct);
            (await StatusAsync(cto)).GetProperty("running").GetBoolean()
                .Should().BeTrue("that is what a page reloaded mid-run must see");
        }

        using var restarted = Corp.RestartedOn(first.DataDir);
        using var again = restarted.ClientFor(Corp.Cto);

        await RunSettles(
            restarted,
            result => result == BackupRunResults.Failed,
            "the startup sweep turned the interrupted run into a failure");
        var swept = await StatusAsync(again);
        swept.GetProperty("running").GetBoolean().Should().BeFalse("and the page no longer shows a spinner");
        swept.GetProperty("lastError").GetString().Should().Contain("the server stopped");
    }

    [Fact]
    public async Task ASettingsSaveThatOMITSTargetsLeavesThemAlone()
    {
        // A client that predates targets — the extension before story 5, a script written against
        // story 3 — sends no `targets` member at all. Treating that as "remove every destination" would
        // silently turn a configured deployment back into a local-only one on the next schedule edit.
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        var store = Store(server);
        var kek = Convert.FromBase64String(Corp.Kek);
        var targets = new BackupTargets(
            kek, new OneClient(), TimeProvider.System, Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);
        await store.WriteSettingsAsync(
            new BackupSettings(
                3,
                30,
                [targets.Seal("s3", "https://s3.example.com", "eu", "vaults", "backups",
                    new TargetSecrets("AKIDEXAMPLE", "secret", string.Empty, string.Empty))]),
            Ct);

        (await Corp.PutJsonAsync(cto, "/api/org/backup/settings", """{"scheduleHourUtc":6,"retentionDays":21}"""))
            .StatusCode.Should().Be(HttpStatusCode.NoContent);

        var after = await store.ReadSettingsAsync(Ct);
        after.ScheduleHourUtc.Should().Be(6, "the schedule did change");
        after.Targets.Should().ContainSingle("and the destination did not go with it");
    }

    [Fact]
    public async Task TheStatusNeverNamesADestinationsCredentials()
    {
        // The new field is a list of kinds, forever. A bucket and a prefix are operational detail that
        // belongs on the backup tab (SealedTarget.Describe already draws them there); a credential
        // belongs nowhere a page polls.
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        await Store(server).WriteSettingsAsync(new BackupSettings(3, 30, TwoBucketsAndAContainer()), Ct);

        var status = await StatusAsync(cto);
        var raw = status.GetRawText();

        Kinds(status).Should().Equal(["azure-blob", "s3"], "a KIND list, and only ever a kind list");
        raw.Should().NotContain("AKIDEXAMPLE").And.NotContain("accessKeyId").And.NotContain("accountKey");
        raw.Should().NotContain("vaults", "a bucket name is not a kind")
            .And.NotContain("nightly", "and neither is a prefix");
    }

    [Fact]
    public async Task EditingTheRegionWhileKeepingTheKeysSavesTheNewRegion()
    {
        // Fix 1 of #134. The identity that decides "kept" is kind|endpoint|bucket|prefix, and the kept
        // record used to be written back WHOLE — so a save that changed only the region wrote the old
        // region back, silently, and S3 signs with the region, so the next run answered 400 from the bucket.
        var stub = new StubTransport();
        var targets = Corp.StubTargets(stub);
        using var server = Corp.ServerWith(targets);
        using var cto = server.ClientFor(Corp.Cto);
        var before = targets.Seal("s3", "https://s3.example.com", "eu-central-1", "vaults", "backups", S3Secrets);
        await Store(server).WriteSettingsAsync(new BackupSettings(3, 30, [before]), Ct);

        (await Corp.PutJsonAsync(
            cto,
            "/api/org/backup/settings",
            """
            {"scheduleHourUtc":3,"retentionDays":30,"targets":[
              {"kind":"s3","endpoint":"https://s3.example.com","region":"eu-west-1",
               "bucket":"vaults","prefix":"backups"}]}
            """)).StatusCode.Should().Be(HttpStatusCode.NoContent);

        var after = (await Store(server).ReadSettingsAsync(Ct)).Targets.Should().ContainSingle().Subject;
        after.Region.Should().Be("eu-west-1", "the edit is the edit");
        (after.Iv, after.Tag, after.Data).Should().Be(
            (before.Iv, before.Tag, before.Data), "and the sealed credentials were kept, not re-sealed");
    }

    [Fact]
    public async Task TheTargetsRouteListsWhereEachDestinationIsAndNeverWhatOpensIt()
    {
        // The read that makes editing ONE destination possible — and the property that makes it safe to
        // exist: where each destination is, whether this server can open its sealed half, and not one
        // byte of that half or of a credential, in any spelling.
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        await Store(server).WriteSettingsAsync(new BackupSettings(3, 30, TwoBucketsAndAContainer()), Ct);

        var response = await cto.GetAsync("/api/org/backup/targets", Ct);

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var raw = await response.Content.ReadAsStringAsync(Ct);
        var listed = JsonDocument.Parse(raw).RootElement;
        listed.GetArrayLength().Should().Be(3, "every configured destination, in the order they are saved");
        var first = listed[0];
        first.GetProperty("kind").GetString().Should().Be("s3");
        first.GetProperty("endpoint").GetString().Should().Be("https://s3.example.com");
        first.GetProperty("region").GetString().Should().Be("eu-central-1");
        first.GetProperty("bucket").GetString().Should().Be("vaults");
        first.GetProperty("prefix").GetString().Should().Be("nightly");
        first.GetProperty("credentials").GetString().Should().Be("sealed", "this server sealed them, so it can open them");
        first.EnumerateObject().Select(field => field.Name).Should().BeEquivalentTo(
            ["kind", "endpoint", "region", "bucket", "prefix", "credentials"], "and nothing else");
        raw.Should().NotContain("\"iv\"").And.NotContain("\"tag\"").And.NotContain("\"data\"", "the sealed half stays on disk");
        raw.Should().NotContain("AKIDEXAMPLE").And.NotContain("shh").And.NotContain("a2V5")
            .And.NotContain("accessKeyId").And.NotContain("accountKey", "and no credential in any spelling");
    }

    [Fact]
    public async Task TheTargetsRouteAnswersTheSharedFixtureShape()
    {
        // contract/backup-targets-v1.json is the EXACT array the route answers, and what BOTH
        // implementations assert: this seeds the two destinations it describes and compares the
        // route's answer to the whole document; the extension feeds the same bytes to readTargets.
        // One file, so a field renamed on one side goes red on the other (plan gate, codex). The LIVE
        // check between the two is src_vs_code/scripts/backup-targets-live.cjs, in the .http job.
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        var mine = new BackupTargets(
            Convert.FromBase64String(Corp.Kek), new OneClient(), TimeProvider.System,
            Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);
        var theirs = new BackupTargets(
            Convert.FromBase64String(Corp.OtherKek), new OneClient(), TimeProvider.System,
            Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);
        await Store(server).WriteSettingsAsync(
            new BackupSettings(
                3,
                30,
                [
                    mine.Seal("s3", "https://s3.example.com", "eu-central-1", "vaults", "nightly", S3Secrets),
                    theirs.Seal(
                        "azure-blob", "https://acct.blob.core.windows.net", string.Empty, "vaults", "nightly",
                        new TargetSecrets(string.Empty, string.Empty, "acct", "a2V5")),
                ]),
            Ct);
        var fixture = JsonDocument.Parse(
            File.ReadAllText(Path.Combine(PrintableKeyTests.RepoRoot(), "contract", "backup-targets-v1.json")));

        var answered = await TargetsAsync(cto);

        JsonSerializer.Serialize(answered).Should().Be(
            JsonSerializer.Serialize(fixture.RootElement),
            "the route answers exactly the document the extension asserts it can read");
    }

    private static async Task<JsonElement> TargetsAsync(HttpClient client)
    {
        var response = await client.GetAsync("/api/org/backup/targets", Ct);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(Ct)).RootElement.Clone();
    }

    private static readonly TargetSecrets S3Secrets = new("AKIDEXAMPLE", "secret", string.Empty, string.Empty);

    /// <summary>Two S3 buckets and one Azure container, sealed — three destinations, two kinds.</summary>
    private static IReadOnlyList<SealedTarget> TwoBucketsAndAContainer()
    {
        var targets = new BackupTargets(
            Convert.FromBase64String(Corp.Kek),
            new OneClient(),
            TimeProvider.System,
            Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);
        var s3 = new TargetSecrets("AKIDEXAMPLE", "shh", string.Empty, string.Empty);
        return
        [
            targets.Seal("s3", "https://s3.example.com", "eu-central-1", "vaults", "nightly", s3),
            targets.Seal("s3", "https://s3.example.com", "eu-central-1", "vaults", "weekly", s3),
            targets.Seal(
                "azure-blob", "https://acct.blob.core.windows.net", string.Empty, "vaults", "nightly",
                new TargetSecrets(string.Empty, string.Empty, "acct", "a2V5")),
        ];
    }

    /// <summary>The configured kinds, read off the status document.</summary>
    private static IEnumerable<string?> Kinds(JsonElement status) =>
        status.GetProperty("configuredTargetKinds").EnumerateArray().Select(kind => kind.GetString());

    /// <summary>A client factory for the tests that only need a target SEALED, never sent to.</summary>
    private sealed class OneClient : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }

    /// <summary>The store the server itself is using, for the states only a restart can produce.</summary>
    private static BackupStore Store(VaultServer server) =>
        (BackupStore)server.Services.GetService(typeof(BackupStore))!;

    /// <summary>
    /// The ONE wait for a detached backup run in this file (PLAN_flaky_backup_endpoint_tests.md §3.3): fifteen
    /// seconds, because a run seals and writes an archive and the whole suite runs in parallel beside it — five
    /// seconds tripped with nothing wrong. Still a guard: a run that never settles fails it.
    /// </summary>
    private static Task RunSettles(VaultServer server, Func<string, bool> settled, string what) =>
        Corp.Eventually(() => settled(Result(server)), what, DetachedRun);

    private static readonly TimeSpan DetachedRun = TimeSpan.FromSeconds(15);

    /// <summary>The persisted result, read off the disk — what a restarted process would read.</summary>
    private static string Result(VaultServer server) =>
        Store(server).ReadStatusAsync(CancellationToken.None).GetAwaiter().GetResult().LastResult;

    private static async Task<JsonElement> StatusAsync(HttpClient client)
    {
        var response = await client.GetAsync("/api/org/backup/status", Ct);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(Ct)).RootElement.Clone();
    }
}
