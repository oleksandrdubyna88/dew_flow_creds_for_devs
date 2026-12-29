using System.Net;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// The runtime settings over the wire — <c>GET</c> and <c>PUT /api/org/settings</c>. Runtime because
/// nothing in them has a cryptographic consequence: the offline lease is one PUT away, and <c>0</c> is the
/// legal "strictly online" rather than an error.
/// </summary>
[Collection(ServerCollection.Name)]
public sealed class OrgSettingsTests
{
    private static string Alice => $"alice@{VaultServer.Domain}";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string SettingsPath(VaultServer server) => Path.Combine(Corp.OrgDir(server), "settings.json");

    [Fact]
    public async Task PutThenGetAndEveryClientReadsTheNewLease()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);

        var put = await Corp.SetOfflineLeaseAsync(cto, 8);

        put.StatusCode.Should().Be(HttpStatusCode.OK);
        var written = await Corp.BodyAsync(put);
        written.GetProperty("offlineLeaseHours").GetInt32().Should().Be(8);
        written.GetProperty("updatedBy").GetString().Should().Be(Corp.Cto, "stamped from the token");
        written.GetProperty("updatedAt").GetInt64().Should().BePositive();
        File.Exists(SettingsPath(server)).Should().BeTrue();

        var read = await Corp.BodyAsync(await cto.GetAsync("/api/org/settings", Ct));
        read.GetProperty("offlineLeaseHours").GetInt32().Should().Be(8);
        read.GetProperty("updatedAt").GetInt64().Should().Be(written.GetProperty("updatedAt").GetInt64());
        var me = await Corp.BodyAsync(await alice.GetAsync("/api/org/me", Ct));
        me.GetProperty("offlineLeaseHours").GetInt32().Should().Be(8, "the document every client reads carries the new lease without a restart");
    }

    [Fact]
    public async Task ANonAdminIs403ForBothVerbs()
    {
        using var server = Corp.Server();
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);

        var get = await alice.GetAsync("/api/org/settings", Ct);
        var put = await Corp.SetOfflineLeaseAsync(alice, 0);

        (await Corp.RefusalAsync(get, HttpStatusCode.Forbidden)).Should().NotBeNullOrWhiteSpace();
        (await Corp.RefusalAsync(put, HttpStatusCode.Forbidden)).Should().NotBeNullOrWhiteSpace();
        File.Exists(SettingsPath(server)).Should().BeFalse("a refused write writes nothing");
    }
}
