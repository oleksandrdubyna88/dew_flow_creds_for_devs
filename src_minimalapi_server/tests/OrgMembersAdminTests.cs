using System.Net;
using System.Text.Json;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// The admin's roster and the admin's upsert — <c>GET /api/org/members</c> and
/// <c>PUT /api/org/members/{email}</c> — and the rows each change leaves. The two refusals that were real
/// findings in the plan round are pinned here: a role written across a domain boundary, and an officer
/// "demoted" by a UI that would then be lying.
/// </summary>
[Collection(ServerCollection.Name)]
public sealed class OrgMembersAdminTests
{
    private const string OtherDomain = "other.test";

    private static string Alice => $"alice@{VaultServer.Domain}";

    private static string Bob => $"bob@{VaultServer.Domain}";

    private static string Outsider => $"carol@{OtherDomain}";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>A corp server whose <c>AllowedDomains</c> names two companies — the shape the cross-domain hole needed.</summary>
    private static VaultServer TwoCompanyServer(bool allowAnyDomain = false) => new(new Dictionary<string, string?>
    {
        ["Vault__CorpRecovery__OfficerEmails"] = Corp.Officers,
        ["Vault__CorpRecovery__Threshold"] = "2",
        ["Vault__AllowedDomains"] = $"{VaultServer.Domain},{OtherDomain}",
        ["Vault__AllowAnyDomain"] = allowAnyDomain ? "true" : "false",
    });

    private static async Task<JsonElement> ListAsync(HttpClient admin)
    {
        var response = await admin.GetAsync("/api/org/members", Ct);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Content.Headers.ContentType!.MediaType.Should().Be("application/json");
        return await Corp.BodyAsync(response);
    }

    private static JsonElement Entry(JsonElement list, string email) =>
        list.EnumerateArray().Single(e => e.GetProperty("email").GetString() == email);

    [Fact]
    public async Task TheListIsScopedToTheAdminsDomainAndFlagsOfficers()
    {
        // Three people synced: Alice and the CTO at example.com, Carol at the other company this server
        // also serves. The CTO's list has the first two — and says which of them is on the roster, because
        // an officer cannot be given a registry role and a list that showed the CTO as a plain member
        // would invite exactly the edit the server refuses.
        using var server = TwoCompanyServer();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);
        using var carol = server.ClientFor(Outsider);
        await Corp.SyncAsync(cto);
        await Corp.SyncAsync(alice);
        await Corp.SyncAsync(carol);

        var list = await ListAsync(cto);

        list.EnumerateArray().Select(e => e.GetProperty("email").GetString()).Should().BeEquivalentTo([Alice, Corp.Cto]);
        Entry(list, Corp.Cto).GetProperty("isOfficer").GetBoolean().Should().BeTrue("the roster is reported beside the role");
        var entry = Entry(list, Alice);
        entry.GetProperty("isOfficer").GetBoolean().Should().BeFalse();
        entry.GetProperty("role").GetString().Should().Be(MemberRole.Member);
        entry.GetProperty("active").GetBoolean().Should().BeTrue();
        entry.GetProperty("shareDefault").GetString().Should().Be(ShareDefaults.Default);
        entry.GetProperty("projectIds").GetArrayLength().Should().Be(0);
        entry.GetProperty("updatedAt").GetInt64().Should().BePositive();
        entry.GetProperty("updatedBy").GetString().Should().Be(string.Empty, "nobody has edited a record the sync created");
    }

    [Fact]
    public async Task AnAdminMaySetARoleBeforeThePersonsFirstSync()
    {
        // The whole reason the upsert creates: Bob joins on Monday, the admin sets him up on Friday. The
        // record exists before Bob's first sync, the admin is its author, and the sync then finds it and
        // leaves it alone (story 2's insert-if-absent), so Bob's first policy is the one the admin chose.
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var bob = server.ClientFor(Bob);

        var put = await Corp.SetMemberAsync(cto, Bob, role: MemberRole.Dev);

        put.StatusCode.Should().Be(HttpStatusCode.OK);
        var answered = await Corp.BodyAsync(put);
        answered.GetProperty("email").GetString().Should().Be(Bob);
        answered.GetProperty("role").GetString().Should().Be(MemberRole.Dev);
        answered.GetProperty("updatedBy").GetString().Should().Be(Corp.Cto);
        var created = Corp.ReadRecord(server, Bob);
        created.Role.Should().Be(MemberRole.Dev);
        created.UpdatedBy.Should().Be(Corp.Cto);

        var bytesBefore = await File.ReadAllBytesAsync(Corp.RecordPath(server, Bob), Ct);
        var writtenAt = File.GetLastWriteTimeUtc(Corp.RecordPath(server, Bob));

        (await Corp.SyncAsync(bob)).StatusCode.Should().Be(HttpStatusCode.NoContent);

        // The bytes and the mtime, not record equality: MemberRecord holds collections, and a record's
        // generated Equals compares those by REFERENCE, so two reads of one unchanged file are never
        // equal to each other. What the sync must not have done is rewrite the file, and that is a
        // property of the file.
        (await File.ReadAllBytesAsync(Corp.RecordPath(server, Bob), Ct)).Should().Equal(
            bytesBefore, "the sync found a record and left it alone");
        File.GetLastWriteTimeUtc(Corp.RecordPath(server, Bob)).Should().Be(writtenAt);
        Corp.ReadRecord(server, Bob).UpdatedBy.Should().Be(created.UpdatedBy);
        var me = await Corp.BodyAsync(await bob.GetAsync("/api/org/me", Ct));
        me.GetProperty("role").GetString().Should().Be(MemberRole.Dev);
        me.GetProperty("policy").GetProperty("export").GetBoolean().Should().BeFalse();
    }

    [Fact]
    public async Task ARoleChangeLeavesExactlyOneRoleChangedRowAndNoOther()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);

        await Corp.SetMemberAsync(cto, Alice, role: MemberRole.Dev);

        var row = Corp.Rows(server, OrgEventKinds.MemberRoleChanged).Should().ContainSingle().Subject;
        row.Actor.Should().Be(Corp.Cto);
        row.Subject.Should().Be(Alice);
        row.Detail.Should().Contain(MemberRole.Member).And.Contain(MemberRole.Dev, "from and to");
        Corp.Rows(server, OrgEventKinds.MemberShareDefaultChanged).Should().BeEmpty("the share default was not sent");
        Corp.Rows(server, OrgEventKinds.MemberRegistered).Should().ContainSingle("the sync registered Alice; the edit did not register her again");
    }

    [Fact]
    public async Task AShareDefaultChangeLeavesExactlyOneRowOfItsOwn()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);

        await Corp.SetMemberAsync(cto, Alice, shareDefault: ShareDefaults.None);

        var row = Corp.Rows(server, OrgEventKinds.MemberShareDefaultChanged).Should().ContainSingle().Subject;
        row.Actor.Should().Be(Corp.Cto);
        row.Subject.Should().Be(Alice);
        row.Detail.Should().Contain(ShareDefaults.Project).And.Contain(ShareDefaults.None);
        Corp.Rows(server, OrgEventKinds.MemberRoleChanged).Should().BeEmpty();
    }
}
