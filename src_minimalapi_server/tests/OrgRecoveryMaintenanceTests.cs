using CredsForDevs.Tests.Leftovers;
using Microsoft.Extensions.Logging.Abstractions;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// The sweep that stops a stalled ceremony living forever.
///
/// <para>Driven against the store directly rather than through the hosted service: the timer is
/// the part least worth testing and the hardest to test quickly, while the decision — which
/// invites are too old — is the part that can be wrong.</para>
/// </summary>
public sealed class OrgRecoveryMaintenanceTests : IDisposable
{
    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private (OrgRecoveryStore Store, string Dir) NewStore()
    {
        var dir = _owned.Dir("recovery");
        return (new OrgRecoveryStore(dir), dir);
    }

    [Fact]
    public async Task ThePublishedKeySurvivesASweep()
    {
        // The sweep bounds an unfinished ceremony. Taking the FINISHED one's key with it would
        // disable corporate recovery on a working server, silently.
        var (store, dir) = NewStore();
        try
        {
            await store.WriteSetupAsync(
                new OrgRecoverySetup
                {
                    SetupId = Guid.NewGuid().ToString(),
                    OrgPublicKey = Convert.ToBase64String(new byte[32]),
                    PublishedAt = DateTimeOffset.UtcNow.AddYears(-2).ToUnixTimeMilliseconds(),
                },
                Ct);

            var sweep = new OrgRecoveryMaintenance(
                store, NullLogger<OrgRecoveryMaintenance>.Instance,
                TimeSpan.FromHours(1), TimeSpan.FromHours(1));
            await sweep.SweepAsync(Ct);

            (await store.ReadSetupAsync(Ct)).Should().NotBeNull("a published key has no TTL");
        }
        finally
        {
            Directory.Delete(dir, recursive: true);
        }
    }

    [Fact]
    public async Task AnExpiredSessionIsClosedAndALiveOneIsLeftAlone()
    {
        // A session is a live authorisation to read one person's vault. It carries its own
        // deadline rather than being aged like an invite, because how long that authorisation
        // stands is a decision made when it starts, not one derived later from a file's mtime.
        var (store, dir) = NewStore();
        try
        {
            var now = DateTimeOffset.UtcNow;
            await store.WriteSessionAsync(
                new RecoverySession
                {
                    SessionId = "expired",
                    InitiatorEmail = "cto@example.com",
                    TargetEmail = "departed@example.com",
                    ExpiresAt = now.AddHours(-1).ToUnixTimeMilliseconds(),
                },
                Ct);
            await store.WriteSessionAsync(
                new RecoverySession
                {
                    SessionId = "live",
                    InitiatorEmail = "cto@example.com",
                    TargetEmail = "departed@example.com",
                    ExpiresAt = now.AddHours(+1).ToUnixTimeMilliseconds(),
                },
                Ct);

            var sweep = new OrgRecoveryMaintenance(
                store, NullLogger<OrgRecoveryMaintenance>.Instance,
                TimeSpan.FromHours(1), TimeSpan.FromHours(72));
            await sweep.SweepAsync(Ct);

            (await store.ReadSessionAsync("expired", Ct)).Should().BeNull();
            (await store.ReadSessionAsync("live", Ct)).Should().NotBeNull("a live session must survive");
        }
        finally
        {
            Directory.Delete(dir, recursive: true);
        }
    }

    [Fact]
    public async Task TheAuditLogSurvivesEverySweepAndKeepsItsOrder()
    {
        // Never pruned, by design: a recovery nobody can look up afterwards is a recovery
        // nobody can question, and being witnessed is the point of a quorum.
        var (store, dir) = NewStore();
        try
        {
            foreach (var target in new[] { "first@example.com", "second@example.com" })
            {
                await store.AppendAuditAsync(
                    new AuditEntryDto(
                        Guid.NewGuid().ToString(), "vault-recovery", "cto@example.com", target,
                        ["cto@example.com", "lead@example.com"], 1, 2),
                    Ct);
            }

            var sweep = new OrgRecoveryMaintenance(
                store, NullLogger<OrgRecoveryMaintenance>.Instance,
                TimeSpan.FromHours(1), TimeSpan.FromMilliseconds(1));
            await sweep.SweepAsync(Ct);

            var entries = new List<AuditEntryDto>();
            await foreach (var entry in store.ReadAuditAsync(Ct))
            {
                entries.Add(entry);
            }

            entries.Should().HaveCount(2);
            entries[0].TargetEmail.Should().Be("first@example.com", "oldest first");
            entries[1].TargetEmail.Should().Be("second@example.com");
        }
        finally
        {
            Directory.Delete(dir, recursive: true);
        }
    }
}
