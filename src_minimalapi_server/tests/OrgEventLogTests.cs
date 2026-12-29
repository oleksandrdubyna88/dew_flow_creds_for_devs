using System.Text;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;

namespace CredVaultServer.Tests;

/// <summary>
/// The event log's writer: what the file looks like after appends, day boundaries and failures. The
/// reader belongs to a later epic; what this one can promise is the shape of the file it leaves behind.
/// </summary>
public sealed class OrgEventLogTests : IDisposable
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly DateTimeOffset Noon = new(2026, 3, 1, 12, 0, 0, TimeSpan.Zero);

    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();
    private readonly string _dir;

    private readonly CapturingLogger<OrgEventLog> _log = new();
    private DateTimeOffset _now = Noon;

    public OrgEventLogTests()
    {
        _dir = _owned.Dir("org-events");
    }

    public void Dispose() => _owned.Dispose();

    private OrgEventLog NewLog(TimeSpan? lockWait = null) => new(_dir, _log, () => _now, lockWait);

    private static OrgEventDto Row(string kind) => new(
        At: Noon.ToUnixTimeMilliseconds(),
        Kind: kind,
        Actor: "admin@example.com",
        Subject: "anna@example.com",
        Project: null,
        ShareId: null,
        EntityName: null,
        EntityKind: null,
        Outcome: null,
        Detail: "member -> dev");

    [Fact]
    public async Task BothMaintenanceSweepsLeaveOrgEventsAlone()
    {
        // Kept forever, by decision. The controls matter as much as the assertion: each sweep is given
        // something it DOES own and is shown to remove it, so "the log survived" cannot be a sweep that
        // never ran.
        var log = NewLog();
        await log.AppendAsync(Row(OrgEventKinds.MemberRegistered), Ct);
        var path = log.PathForDay(Noon);
        File.SetLastWriteTimeUtc(path, new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc));
        var before = await File.ReadAllBytesAsync(path, Ct);

        var vaults = new VaultStore(_dir);
        var share = OldShare();
        await vaults.AppendShareAsync(share.ToEmail, share, Ct);
        var recovery = new OrgRecoveryStore(_dir);
        await recovery.AppendInviteAsync(OldInvite(), Ct);

        await new ShareMaintenance(
                vaults, NullLogger<ShareMaintenance>.Instance, TimeSpan.FromHours(1), TimeSpan.FromDays(1))
            .SweepAsync(Ct);
        await new OrgRecoveryMaintenance(
                recovery, NullLogger<OrgRecoveryMaintenance>.Instance, TimeSpan.FromHours(1), TimeSpan.FromHours(1))
            .SweepAsync(Ct);

        (await vaults.CountSharesAsync(share.ToEmail, Ct)).Should().Be(0, "control: the share sweep ran and pruned what it owns");
        (await CountInvitesAsync(recovery, "lead@example.com")).Should().Be(0, "control: the invite sweep ran and dropped what it owns");
        File.Exists(path).Should().BeTrue("the event log is nobody's to sweep");
        (await File.ReadAllBytesAsync(path, Ct)).Should().Equal(before, "not a byte of it moved");
    }

    private static ShareItem OldShare() => new()
    {
        Id = Guid.NewGuid().ToString(),
        FromEmail = "alice@example.com",
        ToEmail = "bob@example.com",
        EntityName = "old thing",
        EntityKind = "db",
        CreatedAt = DateTimeOffset.UtcNow.AddDays(-40).ToUnixTimeMilliseconds(),
        Salt = Convert.ToBase64String(new byte[16]),
        Iv = Convert.ToBase64String(new byte[12]),
        Tag = Convert.ToBase64String(new byte[16]),
        Data = Convert.ToBase64String(Encoding.UTF8.GetBytes("sealed")),
    };

    private static EscrowInviteItem OldInvite() => new()
    {
        SetupId = Guid.NewGuid().ToString(),
        FromEmail = "cto@example.com",
        ToEmail = "lead@example.com",
        ShareIndex = 1,
        Threshold = 2,
        TotalShares = 3,
        CreatedAt = DateTimeOffset.UtcNow.AddHours(-100).ToUnixTimeMilliseconds(),
        Salt = Convert.ToBase64String(new byte[16]),
        Iv = Convert.ToBase64String(new byte[12]),
        Tag = Convert.ToBase64String(new byte[16]),
        Data = Convert.ToBase64String(new byte[48]),
    };

    private static async Task<int> CountInvitesAsync(OrgRecoveryStore store, string email)
    {
        var seen = 0;
        await foreach (var _ in store.ListInvitesAsync(email, Ct))
        {
            seen++;
        }
        return seen;
    }
}
