using System.Net;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// <c>PUT /api/org/members/{email}/active</c> — the admin's block and unblock, and the row each real
/// transition leaves. Idempotent by design (<c>204</c> whether or not anything changed), refusing what the
/// role upsert refuses for the same reasons, and unable to be failed by the log it writes to afterwards.
/// </summary>
[Collection(ServerCollection.Name)]
public sealed class OrgBlockingAdminTests
{
    private const string OtherDomain = "other.test";

    private static string Alice => $"alice@{VaultServer.Domain}";

    private static string Bob => $"bob@{VaultServer.Domain}";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultServer TwoCompanyServer() => new(new Dictionary<string, string?>
    {
        ["Vault__CorpRecovery__OfficerEmails"] = Corp.Officers,
        ["Vault__CorpRecovery__Threshold"] = "2",
        ["Vault__AllowedDomains"] = $"{VaultServer.Domain},{OtherDomain}",
    });

    [Fact]
    public async Task TheBlockedPersonIsRefusedOnTheVeryNextRequest()
    {
        // The whole promise of the epic in one request: an admin blocks somebody, and their next call — a
        // vault read that was served a moment ago — meets the 403 with the reason header.
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var bob = server.ClientFor(Bob);
        await Corp.SyncAsync(bob);
        (await bob.GetAsync("/api/vault", Ct)).StatusCode.Should().Be(HttpStatusCode.OK, "precondition: served");

        (await Corp.SetActiveAsync(cto, Bob, active: false)).StatusCode.Should().Be(HttpStatusCode.NoContent);
        var refused = await bob.GetAsync("/api/vault", Ct);

        refused.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        refused.Headers.GetValues(CallerStanding.ReasonHeader).Should().Equal([CallerStanding.AccountDeactivated]);
    }

    [Fact]
    public async Task UnblockingRestoresThePersonAndLeavesOneUnblockedRow()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var bob = server.ClientFor(Bob);
        await Corp.SyncAsync(bob);
        await Corp.SetActiveAsync(cto, Bob, active: false);

        var put = await Corp.SetActiveAsync(cto, Bob, active: true);
        var served = await bob.GetAsync("/api/vault", Ct);

        put.StatusCode.Should().Be(HttpStatusCode.NoContent);
        served.StatusCode.Should().Be(HttpStatusCode.OK, "reversible — decision 5");
        served.Headers.Contains(CallerStanding.ReasonHeader).Should().BeFalse();
        var row = Corp.Rows(server, OrgEventKinds.MemberUnblocked).Should().ContainSingle().Subject;
        row.Actor.Should().Be(Corp.Cto);
        row.Subject.Should().Be(Bob);
        Corp.Rows(server, OrgEventKinds.MemberBlocked).Should().ContainSingle("the earlier block is still on the record");
    }

    [Fact]
    public async Task BlockingSomebodyWhoNeverSyncedCreatesTheRecordInactive()
    {
        // The upsert creates, as the role upsert does: an admin may shut a door before the person has
        // ever opened it. The record carries the admin's stamp and the registered row names the admin.
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var bob = server.ClientFor(Bob);

        (await Corp.SetActiveAsync(cto, Bob, active: false)).StatusCode.Should().Be(HttpStatusCode.NoContent);

        var record = Corp.ReadRecord(server, Bob);
        record.Active.Should().BeFalse();
        record.UpdatedBy.Should().Be(Corp.Cto);
        Corp.Rows(server, OrgEventKinds.MemberRegistered).Should().ContainSingle().Which.Actor.Should().Be(Corp.Cto);
        Corp.Rows(server, OrgEventKinds.MemberBlocked).Should().ContainSingle();
        (await bob.GetAsync("/api/vault", Ct)).StatusCode.Should().Be(HttpStatusCode.Forbidden, "the first sync never happens");
    }

    [Fact]
    public async Task ACrossDomainTargetIs403AndNothingIsWritten()
    {
        using var server = TwoCompanyServer();
        using var cto = server.ClientFor(Corp.Cto);
        var outsider = $"carol@{OtherDomain}";

        var put = await Corp.SetActiveAsync(cto, outsider, active: false);

        (await Corp.RefusalAsync(put, HttpStatusCode.Forbidden)).Should().Contain("domain");
        File.Exists(Corp.RecordPath(server, outsider)).Should().BeFalse();
    }

    [Fact]
    public async Task ANonAdminIs403AndBlocksNobody()
    {
        using var server = Corp.Server();
        using var alice = server.ClientFor(Alice);
        using var bob = server.ClientFor(Bob);
        await Corp.SyncAsync(alice);
        await Corp.SyncAsync(bob);

        var put = await Corp.SetActiveAsync(alice, Bob, active: false);

        (await Corp.RefusalAsync(put, HttpStatusCode.Forbidden)).Should().NotBeNullOrWhiteSpace();
        Corp.ReadRecord(server, Bob).Active.Should().BeTrue();
        (await bob.GetAsync("/api/vault", Ct)).StatusCode.Should().Be(HttpStatusCode.OK);
    }
}
