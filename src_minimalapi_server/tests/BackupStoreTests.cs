using System.Security.Cryptography;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;

namespace CredVaultServer.Tests;

/// <summary>
/// The four files a backup deployment keeps, and the one thing it deliberately cannot do.
/// </summary>
/// <remarks>
/// The properties worth a test here are all about the failures that are silent: a second key minted
/// over a first, a key sealed to words nobody saw, a KEK that changed under an existing key, and the
/// key travelling inside the archive it opens.
/// </remarks>
public class BackupStoreTests : IDisposable
{
    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    private static readonly CancellationToken Ct = CancellationToken.None;

    [Fact]
    public async Task TwoMintsAtOnceCannotBOTHHandOverWords()
    {
        // The narrow race with the widest consequence. Reading the key's state and writing over it are
        // two operations, and the AwaitingAcknowledgement branch REPLACES: two administrators pressing
        // mint in the same second would both read "awaiting", both replace, and both be handed
        // words — of which one set opens nothing, while the person holding it believes they have the
        // deployment's backup key and finds out during a restore.
        var dir = TempDir();
        var store = Store(dir, out _);
        var first = await store.MintKeyAsync(Ct);
        first.Formatted.Should().NotBeEmpty();
        (await store.FindKeyAsync(Ct)).Status.Should().Be(BackupKeyLookup.AwaitingAcknowledgement);

        // A second process, mid-mint: it holds the same handle this one would take.
        using var held = new FileStream(
            Path.Combine(dir, "org", "backup", "key.lock"),
            FileMode.OpenOrCreate,
            FileAccess.ReadWrite,
            FileShare.None);

        var second = await store.MintKeyAsync(Ct);

        second.Formatted.Should().BeEmpty(
            "a second minter is refused, never handed words that open nothing");
        second.Status.Should().Be(BackupKeyLookup.Ready);
        BackupKey.KeyFrom(BackupKey.Parse(first.Formatted).Core).Should().NotBeNull(
            "and the first minter's words are still the deployment's key");
    }

    [Fact]
    public async Task MintingAgainAfterTheWordsWereShownChangesNothingAndHandsOverNoWords()
    {
        // Once a run could have used it, a second key would orphan every archive taken under the first.
        var dir = TempDir();
        var store = Store(dir, out _);
        await store.MintKeyAsync(Ct);
        (await store.AcknowledgeKeyShownAsync(Ct)).Should().BeTrue();
        var key = (await store.FindKeyAsync(Ct)).Key;

        var again = await store.MintKeyAsync(Ct);

        again.Status.Should().Be(BackupKeyLookup.Ready);
        again.Formatted.Should().BeEmpty("the words cannot be produced a second time — HKDF does not run backwards");
        (await store.FindKeyAsync(Ct)).Key.Should().Equal(key);
    }

    [Fact]
    public async Task AKeyThisServerCannotOpenIsUNREADABLEAndNothingIsMintedOverIt()
    {
        // A KEK changed by a restore or a typo. Answering "absent" here would mint a second key while
        // every existing archive stayed sealed to the first — data present and permanently unopenable.
        var dir = TempDir();
        var mine = Store(dir, out _);
        await mine.MintKeyAsync(Ct);
        (await mine.AcknowledgeKeyShownAsync(Ct)).Should().BeTrue();

        var theirs = new BackupStore(dir, RandomNumberGenerator.GetBytes(Key32.Bytes), NullLogger<BackupStore>.Instance);

        (await theirs.FindKeyAsync(Ct)).Status.Should().Be(BackupKeyLookup.Unreadable);
        (await theirs.MintKeyAsync(Ct)).Formatted.Should().BeEmpty();
        (await mine.FindKeyAsync(Ct)).Status.Should().Be(
            BackupKeyLookup.Ready, "and the real key is untouched by the server that could not read it");
    }

    [Fact]
    public async Task AStatusWriteLandsWhileSomebodyIsReadingTheStatus()
    {
        // The status file has one writer — the run — and many readers: the page's poll, the scheduler's
        // tick, a test waiting for a detached run. On Windows a replace is REFUSED ("Access to the path is
        // denied") while any of them has the file open, and the run's terminal write was the casualty: the
        // run became "failed", or, when the failure path's own write was refused too, stayed "in progress"
        // with its hosted service dead. Measured before the fix: 102 to 152 of these 200 writes refused, over six runs.
        // On Linux a rename never waits for a reader, so there this is green either way.
        var store = Store(TempDir(), out _);
        await store.WriteStatusAsync(new BackupStatus(1, BackupRunResults.InProgress, string.Empty, 0, [], 0), Ct);
        using var stop = new CancellationTokenSource();
        var reading = Task.Run(
            async () =>
            {
                while (!stop.IsCancellationRequested)
                {
                    await store.ReadStatusAsync(Ct);
                }
            },
            TestContext.Current.CancellationToken);
        var refused = new List<string>();
        for (var at = 2; at <= 201; at++)
        {
            try
            {
                await store.WriteStatusAsync(
                    new BackupStatus(at, BackupRunResults.Succeeded, string.Empty, 1, [], at), Ct);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                refused.Add(e.Message);
            }
        }
        await stop.CancelAsync();
        await reading;

        refused.Should().BeEmpty("a reader must never cost the writer its write ({0} of 200 refused)", refused.Count);
        (await store.ReadStatusAsync(Ct)).LastRunAt.Should().Be(201, "and the last write is the one on disk");
    }

    [Fact]
    public async Task FilesWrittenBeforeTargetsExistedReadBackWithAnEmptyListAndNotANullOne()
    {
        // The upgrade case, and the one nobody runs locally: every deployment that configured a backup
        // under story 3 has a settings.json and a status.json with no `targets` member at all. A DTO
        // field the document omits is NULL whatever its initializer says, so the first `foreach` over
        // it is a NullReferenceException and a 500 on the status page of a server that was working.
        // Normalised where the value is READ, which is this store and not each of its callers.
        var dir = TempDir();
        var store = Store(dir, out _);
        var backup = Path.Combine(dir, "org", "backup");
        Directory.CreateDirectory(backup);
        File.WriteAllText(Path.Combine(backup, "settings.json"), """{"scheduleHourUtc":3,"retentionDays":30}""");
        File.WriteAllText(
            Path.Combine(backup, "status.json"),
            """{"lastRunAt":1234,"lastResult":"ok","lastError":"","bytes":4096}""");

        var settings = await store.ReadSettingsAsync(Ct);
        var status = await store.ReadStatusAsync(Ct);

        settings.Targets.Should().NotBeNull().And.BeEmpty("a deployment that predates targets has none");
        settings.ScheduleHourUtc.Should().Be(3, "and everything it DID configure is still there");
        status.Targets.Should().NotBeNull().And.BeEmpty();
        status.LastResult.Should().Be("ok");
    }

    [Fact]
    public async Task AcknowledgingWhenThereIsNoKeyYetIsRefusedAndLeavesNoMarker()
    {
        // The hole this closes: writing the marker on a fresh deployment leaves it lying there, and the
        // next mint comes up Ready immediately — archives sealed under words nobody was ever shown,
        // which is the exact failure the marker exists to prevent.
        var dir = TempDir();
        var store = Store(dir, out _);

        (await store.AcknowledgeKeyShownAsync(Ct)).Should().BeFalse("there is nothing to acknowledge");

        var minted = await store.MintKeyAsync(Ct);
        minted.Formatted.Should().NotBeEmpty();
        (await store.FindKeyAsync(Ct)).Status.Should().Be(
            BackupKeyLookup.AwaitingAcknowledgement, "the fresh key still waits for its own acknowledgement");
    }

    [Fact]
    public async Task AKeyABackupHasAlreadyRunUnderIsKeptEvenWhenItsMarkerHasGoneMissing()
    {
        // The marker can be DELETED — a partial restore, somebody tidying, a permissions accident — and
        // if its absence alone licensed a replacement, a key that months of archives are sealed to would
        // be overwritten and every one of them orphaned. So the run history is the second half of the
        // guard: a deployment that has ever completed a backup keeps its key whatever the marker says.
        var dir = TempDir();
        var store = Store(dir, out _);
        await store.MintKeyAsync(Ct);
        (await store.AcknowledgeKeyShownAsync(Ct)).Should().BeTrue();
        var key = (await store.FindKeyAsync(Ct)).Key;
        await store.WriteStatusAsync(
            new BackupStatus(1_700_000_000_000, "ok", string.Empty, 4096, [], 1_700_000_000_000), Ct);
        File.Delete(Path.Combine(dir, "org", "backup", "key.shown"));

        var again = await store.MintKeyAsync(Ct);

        again.Status.Should().Be(BackupKeyLookup.Unreadable);
        again.Formatted.Should().BeEmpty();
        (await store.FindKeyAsync(Ct)).Key.Should().Equal(key, "the key that archives are sealed to survives");
    }

    private static BackupStore Store(string dir, out byte[] kek)
    {
        kek = RandomNumberGenerator.GetBytes(Key32.Bytes);
        return new BackupStore(dir, kek, NullLogger<BackupStore>.Instance);
    }

    private string TempDir() => _owned.Dir("backup-store");
}
