using System.Net;
using System.Security.Cryptography;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Primitives;

namespace CredVaultServer.Tests;

/// <summary>
/// One run: the claim, the refusals, the durable status, and the sweep after a crash.
/// </summary>
/// <remarks>
/// The properties here are the ones an administrator finds out about at the worst moment: a run that
/// never happened and said nothing, a page stuck on a spinner for a run that died, two runs over one
/// data directory, and a retention pass that deleted everything.
/// </remarks>
public class BackupRunnerTests : IDisposable
{
    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    private static readonly CancellationToken Ct = CancellationToken.None;

    private static readonly DateTimeOffset Noon = DateTimeOffset.Parse("2026-09-07T12:00:00Z").ToUniversalTime();

    [Fact]
    public async Task TheArchiveOpensWithTheKeyTheAdministratorWroteDown()
    {
        // The property the whole epic exists for, asserted end to end: what a person holds opens what
        // the scheduled run produced.
        var world = await Ready();
        await world.Runner.RunAsync("admin@corp.com", Ct);

        var restored = Path.Combine(TempDir(), "restored");
        BackupArchive.Extract(
            world.Backups.NewestArchive().Path, restored, BackupKey.KeyFrom(BackupKey.Parse(world.Words).Core));

        File.ReadAllText(Path.Combine(restored, "vaults", "alice.json")).Should().Be("alice");
    }

    [Fact]
    public async Task TheArchiveCarriesTheConfigurationSnapshotAndNotTheBackupKey()
    {
        // Both halves of one decision: the snapshot travels so a restore onto a fresh host can work,
        // and org/backup stays out so the archive never carries the key that opens it.
        var world = await Ready();
        await world.Runner.RunAsync("admin@corp.com", Ct);
        var restored = Path.Combine(TempDir(), "restored");
        BackupArchive.Extract(
            world.Backups.NewestArchive().Path, restored, BackupKey.KeyFrom(BackupKey.Parse(world.Words).Core));

        var listing = Directory.EnumerateFiles(restored, "*", SearchOption.AllDirectories)
            .Select(path => Path.GetRelativePath(restored, path).Replace('\\', '/'))
            .ToArray();

        listing.Should().Contain(BackupConfigSnapshot.EntryName);
        listing.Should().NotContain(name => name.StartsWith("org/backup/", StringComparison.Ordinal));
        File.ReadAllText(Path.Combine(restored, BackupConfigSnapshot.EntryName))
            .Should().Contain("Vault__LoginKey__Kek=", "a restore onto a fresh host needs it");
    }

    [Fact]
    public async Task ASecondRunWhileOneHoldsTheClaimIsRefused()
    {
        var world = await Ready();
        using var held = world.Backups.TryClaim();
        held.Taken.Should().BeTrue();

        var outcome = await world.Runner.RunAsync("admin@corp.com", Ct);

        outcome.Started.Should().BeFalse();
        outcome.Why.Should().Contain("already running");
    }

    [Fact]
    public async Task ARunWithAKeyNobodyHasAcknowledgedRefusesAndSaysWhy()
    {
        // Story 2's whole point, enforced here: an archive sealed under words that reached no person is
        // an archive nobody can open.
        var world = World();
        await world.Backups.MintKeyAsync(Ct);

        var outcome = await world.Runner.RunAsync("admin@corp.com", Ct);

        outcome.Started.Should().BeFalse();
        outcome.Why.Should().Contain("nobody has confirmed writing it down");
        world.Backups.Archives().Should().BeEmpty("and nothing was written");
    }

    [Fact]
    public async Task AFailedRunKeepsTheLastSuccessOfTheRunBeforeIt()
    {
        // The whole point of the second instant: a bad night must not erase the good one before it. The
        // previous success is a stamp the frozen clock cannot produce, so "kept", "re-stamped" and
        // "zeroed" are three different numbers here rather than one.
        var stub = new StubTransport().Answer(HttpStatusCode.Forbidden, "denied");
        var world = await Ready(transport: stub);
        await world.Backups.WriteStatusAsync(Succeeded(Earlier), Ct);
        await Configured(world);

        await world.Runner.RunAsync("admin@corp.com", Ct);

        var status = await world.Backups.ReadStatusAsync(Ct);
        status.LastResult.Should().Be(BackupRunResults.Failed, "the destination refused");
        status.LastRunAt.Should().Be(Noon.ToUnixTimeMilliseconds(), "the run itself is recorded");
        status.LastSuccessAt.Should().Be(Earlier, "and the success before it is kept, not moved and not erased");
    }

    /// <summary>A day before the frozen clock — an instant no writer under test can produce by itself.</summary>
    private static readonly long Earlier = Noon.AddDays(-1).ToUnixTimeMilliseconds();

    /// <summary>A status whose last run succeeded at <paramref name="at"/>, exactly as a finish writes it.</summary>
    private static BackupStatus Succeeded(long at) =>
        new(at, BackupRunResults.Succeeded, string.Empty, 4096, [], at);

    [Fact]
    public async Task TheSweepREMOVESAConfigurationSnapshotAKilledRunLeftInPlaintext()
    {
        // The run deletes it in a `finally`, and a `finally` does not run when a container is killed —
        // so a `docker kill` mid-build leaves this deployment's KEK and its local signing key sitting
        // in clear on the volume that the archive's encryption exists to protect. Nothing else on this
        // server would ever look at that file again.
        var world = await Ready();
        var snapshot = Path.Combine(world.Dir, BackupConfigSnapshot.EntryName);
        Directory.CreateDirectory(Path.Combine(world.Dir, "org", "backup"));
        File.WriteAllText(snapshot, "Vault__LoginKey__Kek=the-whole-deployment");

        await world.Backups.SweepOrphanedRunAsync(Ct);

        File.Exists(snapshot).Should().BeFalse("nothing is running, so no snapshot may exist");
    }

    [Fact]
    public async Task TheSweepLeavesTheSnapshotOfARunThatIsSTILLBuilding()
    {
        // The other side of it, and the one that would corrupt a live backup: while a run holds the
        // claim, the snapshot belongs to it and is about to travel inside the archive.
        var world = await Ready();
        var snapshot = Path.Combine(world.Dir, BackupConfigSnapshot.EntryName);
        Directory.CreateDirectory(Path.Combine(world.Dir, "org", "backup"));
        File.WriteAllText(snapshot, "Vault__LoginKey__Kek=the-whole-deployment");
        using var held = world.Backups.TryClaim();
        held.Taken.Should().BeTrue();

        await world.Backups.SweepOrphanedRunAsync(Ct);

        File.Exists(snapshot).Should().BeTrue("a live run is still going to seal it into the archive");
    }

    [Fact]
    public async Task ARunKeepsWhateverRetentionSaysToKeepAndNothingElseDecides()
    {
        // Retention is the ONLY policy over this directory. An earlier version also kept just the
        // newest archive on every run, which quietly made the admin's retention setting mean nothing
        // locally — two policies over one directory, and the one nobody configured winning.
        var world = await Ready();
        Directory.CreateDirectory(world.Backups.ArchivesDir);
        await world.Backups.WriteSettingsAsync(new BackupSettings(3, 30, []), Ct);
        var recent = ArchiveName.For(DateTimeOffset.Parse("2026-09-05T03:00:00Z"));
        var ancient = ArchiveName.For(DateTimeOffset.Parse("2026-01-01T03:00:00Z"));
        File.WriteAllText(Path.Combine(world.Backups.ArchivesDir, recent), "inside the window");
        File.WriteAllText(Path.Combine(world.Backups.ArchivesDir, ancient), "long past it");

        await world.Runner.RunAsync("admin@corp.com", Ct);

        var kept = world.Backups.Archives().Select(archive => archive.Name).ToArray();
        kept.Should().Contain(ArchiveName.For(Noon)).And.Contain(recent, "30 days keeps it");
        kept.Should().NotContain(ancient, "and the window is what removed the other one");
    }

    [Fact]
    public async Task TheConfigurationSnapshotDoesNotStayOnDiskAfterTheRun()
    {
        // It holds the deployment's secrets in PLAINTEXT — that is the point of it, and it is why it
        // belongs inside the sealed archive and nowhere else. Leaving it in the data directory would
        // put the KEK unencrypted on the volume the archive's encryption exists to protect.
        var world = await Ready();

        await world.Runner.RunAsync("admin@corp.com", Ct);

        File.Exists(Path.Combine(world.Dir, BackupConfigSnapshot.EntryName)).Should().BeFalse();
    }

    [Fact]
    public async Task AFailureThatIsNotAFileProblemStillEndsTheRunRatherThanLeavingASpinner()
    {
        // The catch-all. This runs detached, so anything not caught leaves the status saying "in
        // progress" until the next restart sweeps it — a spinner all night and no failure row.
        //
        // The provocation has to be an exception the narrow catch would NOT have caught, which is the
        // whole point: a first attempt used a key of the wrong length and proved nothing, because the
        // archive format refuses that with a BackupArchiveException. A configuration whose read throws
        // is a real shape — a provider backed by something that has gone away — and it is none of the
        // three types the old catch listed.
        var dir = TempDir();
        var kek = RandomNumberGenerator.GetBytes(Key32.Bytes);
        var backups = new BackupStore(dir, kek, NullLogger<BackupStore>.Instance);
        var runner = new BackupRunner(
            backups, dir, new ThrowingConfig(), null, Targets(kek), Clock(), NullLogger<BackupRunner>.Instance);
        await backups.MintKeyAsync(Ct);
        (await backups.AcknowledgeKeyShownAsync(Ct)).Should().BeTrue();

        var outcome = await runner.RunAsync("admin@corp.com", Ct);

        outcome.Started.Should().BeTrue("it started; it is the finishing that went wrong");
        var status = await backups.ReadStatusAsync(Ct);
        status.LastResult.Should().Be(BackupRunResults.Failed);
        status.LastError.Should().Contain("the configuration provider is gone", "the reason reaches the page");
        backups.RunIsLive().Should().BeFalse("and the claim went with it");
    }

    [Fact]
    public async Task ARunThatCannotRecordItsStartReleasesTheClaimRatherThanHoldingItForEver()
    {
        // The claim is released by the ticket, and a failed status write happens before there is one.
        // Without this, a full disk would leave run.lock held by a live process with no run behind it
        // and every later attempt answering "already running" for the life of the server.
        var world = await Ready();
        var statusPath = Path.Combine(world.Dir, "org", "backup", "status.json");
        File.Delete(statusPath);
        Directory.CreateDirectory(statusPath);

        var start = await world.Runner.BeginAsync("admin@corp.com", Ct);

        start.Ticket.Should().BeNull();
        start.Refusal.Why.Should().Contain("could not be recorded as started");
        world.Backups.RunIsLive().Should().BeFalse("the claim went with the failure");
    }

    [Fact]
    public void RetentionNeverEmptiesTheDirectory()
    {
        // The shell backup's own floor (deploy/backup/backup-once.sh:129), reproduced rather than
        // reinvented: a clock that jumped, a server that was down for a month, or an upload that has
        // not worked must not turn "prune old backups" into "delete every backup".
        var world = World();
        Directory.CreateDirectory(world.Backups.ArchivesDir);
        foreach (var at in new[] { "2026-01-01T03:00:00Z", "2026-01-02T03:00:00Z" })
        {
            File.WriteAllText(
                Path.Combine(world.Backups.ArchivesDir, ArchiveName.For(DateTimeOffset.Parse(at))), "ancient");
        }

        world.Backups.PruneArchivesOlderThan(Noon, 30).Should().Be(0, "every one of them is old");

        world.Backups.Archives().Should().HaveCount(2);
    }

    [Fact]
    public void AFileTheSweepCannotAccountForIsNotDeleted()
    {
        // Somebody's own copy of something, sitting where they put it, is not this pass's to remove.
        var world = World();
        Directory.CreateDirectory(world.Backups.ArchivesDir);
        var theirs = Path.Combine(world.Backups.ArchivesDir, "somebody-elses.cvbk");
        File.WriteAllText(theirs, "not ours");
        File.WriteAllText(
            Path.Combine(world.Backups.ArchivesDir, ArchiveName.For(DateTimeOffset.Parse("2026-01-01T03:00:00Z"))),
            "ours, and ancient");
        File.WriteAllText(
            Path.Combine(world.Backups.ArchivesDir, ArchiveName.For(DateTimeOffset.Parse("2026-09-06T03:00:00Z"))),
            "ours, and recent");

        world.Backups.PruneArchivesOlderThan(Noon, 30).Should().Be(1);

        File.Exists(theirs).Should().BeTrue();
    }

    /// <summary>Takes the write bit off a directory and puts it back.</summary>
    private sealed class WritableAgain : IDisposable
    {
        private readonly string _dir;

        public WritableAgain(string dir)
        {
            _dir = dir;
            Chmod(dir, UnixFileMode.UserRead | UnixFileMode.UserExecute);
        }

        public void Dispose() =>
            Chmod(_dir, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);

        /// <summary>Guarded rather than suppressed: the analyser is right that this is Unix-only.</summary>
        private static void Chmod(string dir, UnixFileMode mode)
        {
            if (!OperatingSystem.IsWindows())
            {
                File.SetUnixFileMode(dir, mode);
            }
        }
    }

    private sealed record Deployment(
        string Dir, BackupStore Backups, BackupRunner Runner, string Words, BackupTargets Targets);

    private Deployment World(bool withLog = false, StubTransport? transport = null)
    {
        var dir = TempDir();
        var kek = RandomNumberGenerator.GetBytes(Key32.Bytes);
        var backups = new BackupStore(dir, kek, NullLogger<BackupStore>.Instance);
        var events = withLog
            ? new OrgEventLog(dir, NullLogger<OrgEventLog>.Instance, () => Noon)
            : null;
        // The same instance seals the target and builds its client, because a target sealed under one
        // KEK and opened under another is a different test — the one BackupStoreTests already runs.
        var targets = Targets(kek, transport);
        return new Deployment(
            dir,
            backups,
            new BackupRunner(backups, dir, Config(), events, targets, Clock(), NullLogger<BackupRunner>.Instance),
            string.Empty,
            targets);
    }

    /// <summary>A deployment with a key somebody has written down, and one vault to archive.</summary>
    private async Task<Deployment> Ready(bool withLog = false, StubTransport? transport = null)
    {
        var world = World(withLog, transport);
        var minted = await world.Backups.MintKeyAsync(Ct);
        (await world.Backups.AcknowledgeKeyShownAsync(Ct)).Should().BeTrue();
        Directory.CreateDirectory(Path.Combine(world.Dir, "vaults"));
        File.WriteAllText(Path.Combine(world.Dir, "vaults", "alice.json"), "alice");
        return world with { Words = minted.Formatted };
    }

    private static IConfiguration Config() =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Vault:DataDir"] = "/data",
                ["Vault:LoginKey:Kek"] = "a-secret",
                ["Auth:Local:SigningKey"] = "another",
            })
            .Build();

    private static TimeProvider Clock() => new FrozenClock(Noon);

    /// <summary>
    /// The target factory. Most tests here configure NO target and never ask it to build one; the ones
    /// that do hand in a stubbed transport, so a whole run can be driven without a network.
    /// </summary>
    private static BackupTargets Targets(byte[] kek, StubTransport? transport = null) =>
        new(kek, new Clients(transport), Clock(), NullLogger<BackupTargets>.Instance);

    private sealed class Clients(StubTransport? transport) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) =>
            transport is null ? new HttpClient() : new HttpClient(transport, disposeHandler: false);
    }

    /// <summary>One S3 destination, sealed by the same factory the run will open it with.</summary>
    private static async Task Configured(Deployment world)
    {
        await world.Backups.WriteSettingsAsync(
            BackupSettings.Default with
            {
                Targets =
                [
                    world.Targets.Seal(
                        TargetKinds.S3,
                        "https://s3.example.com",
                        "eu-central-1",
                        "vaults",
                        "backups",
                        new TargetSecrets("AKIDEXAMPLE", "secret", string.Empty, string.Empty)),
                ],
            },
            Ct);
    }

    private string TempDir() => _owned.Dir("backup-run");

    /// <summary>
    /// A configuration whose reads throw — a provider backed by something that has gone away.
    /// </summary>
    /// <remarks>
    /// It exists to raise an exception that is NOT one of the file exceptions, which is the only way to
    /// tell a catch-all from a catch-three.
    /// </remarks>
    private sealed class ThrowingConfig : IConfiguration
    {
        public string? this[string key]
        {
            get => throw new InvalidOperationException("the configuration provider is gone");
            set => throw new InvalidOperationException("the configuration provider is gone");
        }

        public IEnumerable<IConfigurationSection> GetChildren() => [];

        public IChangeToken GetReloadToken() => throw new InvalidOperationException("the configuration provider is gone");

        public IConfigurationSection GetSection(string key) =>
            throw new InvalidOperationException("the configuration provider is gone");
    }

    private sealed class FrozenClock(DateTimeOffset at) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => at;
    }
}
