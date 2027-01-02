using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;

namespace CredVaultServer.Tests;

/// <summary>
/// Registration, and the document every client reads: who gets written into the registry and when, and
/// what <c>GET /api/org/me</c> answers before and after — on a corp server and on a personal one.
/// </summary>
/// <remarks>
/// <para>The two rules under test pull in opposite directions and both have to hold: the first vault
/// write registers a person, and reading <c>/api/org/me</c> registers nobody. Registering on read
/// would fill an admin's list with every token that ever asked; not registering on write would leave
/// the roster empty until an admin typed it in.</para>
/// </remarks>
[Collection(ServerCollection.Name)]
public sealed class OrgMembersTests
{
    private static string Alice => $"alice@{VaultServer.Domain}";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task<JsonElement> MeAsync(HttpClient client)
    {
        var response = await client.GetAsync("/api/org/me", Ct);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(Ct)).RootElement;
    }

    [Fact]
    public async Task WhatAnAdminDecidedOutlivesTheVault()
    {
        // The record went with the vault, and the next sync registered the person as an ordinary member (#620).
        using var server = Corp.Server();
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);
        var registry = new OrgMembersStore(server.DataDir, NullLogger<OrgMembersStore>.Instance);
        await registry.UpsertAsync(Alice, r => r with { Role = MemberRole.Dev, Projects = [new("p1", ShareDefaults.None)] }, Corp.Cto, Ct);

        (await alice.DeleteAsync("/api/vault", Ct)).StatusCode.Should().Be(HttpStatusCode.NoContent);
        await Corp.SyncAsync(alice);

        var me = await MeAsync(alice);
        me.GetProperty("role").GetString().Should().Be(MemberRole.Dev);
        me.GetProperty("policy").GetProperty("export").GetBoolean().Should().BeFalse();
        me.GetProperty("projects").EnumerateArray().Select(p => p.GetProperty("projectId").GetString()).Should().Equal("p1");
    }

    [Fact]
    public async Task OnlyAnUntouchedRecordGoesWithTheVaultAlsoWithTheRosterOff()
    {
        // No roster: a wrong setting for an hour must lose nobody's role. Each edit is one the file can hold with an empty
        // updatedBy, because an operator may write it by hand.
        using var server = new VaultServer();
        using var alice = server.ClientFor(Alice);
        var path = Corp.RecordPath(server, Alice);
        async Task<string?> LeftAfterDeleteAsync(string record)
        {
            await File.WriteAllTextAsync(path, record, Ct);
            await Corp.SyncAsync(alice);
            (await alice.DeleteAsync("/api/vault", Ct)).StatusCode.Should().Be(HttpStatusCode.NoContent, record);
            return File.Exists(path) ? await File.ReadAllTextAsync(path, Ct) : null;
        }

        await new OrgMembersStore(server.DataDir, NullLogger<OrgMembersStore>.Instance).InsertIfAbsentAsync(Alice, Ct);
        var untouched = await File.ReadAllTextAsync(path, Ct);
        string With(string field, string json)
        {
            var record = JsonNode.Parse(untouched)!.AsObject();
            record[field] = JsonNode.Parse(json);
            return record.ToJsonString();
        }

        (await LeftAfterDeleteAsync(untouched)).Should().BeNull("nobody decided anything");
        string[] decided =
        [
            With("role", "\"dev\""), With("active", "false"), With("shareDefault", "\"none\""), With("loginKeyVersion", "1"),
            With("projects", """[{"projectId":"p1","share":"project"}]"""),
            With("pendingFolderRemovals", """[{"projectId":"p1","deleteFolder":true,"at":1}]"""),
            With("updatedBy", $"\"{Corp.Cto}\""), With("ofANewerBuild", "1"),
            "not a record",
        ];
        foreach (var record in decided)
        {
            (await LeftAfterDeleteAsync(record)).Should().Be(record);
        }
    }

    [Fact]
    public async Task OrgMeInPersonalModeAnswersCorpModeFalse()
    {
        // And the answer consults nothing. A record left over from a roster since removed — Alice as a
        // blocked developer — must change no field: a personal server has to be indistinguishable from
        // one that never had a registry, or "switch corp mode off" would not mean off.
        using var server = new VaultServer();
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);
        var leftover = new OrgMembersStore(server.DataDir, NullLogger<OrgMembersStore>.Instance);
        await leftover.UpsertAsync(Alice, r => r with { Role = MemberRole.Dev, Active = false }, "admin@example.com", Ct);

        var me = await MeAsync(alice);

        me.GetProperty("corpMode").GetBoolean().Should().BeFalse();
        me.GetProperty("email").GetString().Should().Be(Alice);
        me.GetProperty("role").GetString().Should().Be(MemberRole.Member);
        me.GetProperty("active").GetBoolean().Should().BeTrue();
        me.GetProperty("isOfficer").GetBoolean().Should().BeFalse();
        me.GetProperty("shareDefault").GetString().Should().Be(ShareDefaults.Default);
        me.GetProperty("projects").GetArrayLength().Should().Be(0);
        me.GetProperty("pendingFolderRemovals").GetArrayLength().Should().Be(0);
        me.GetProperty("policy").GetProperty("export").GetBoolean().Should().BeTrue();
        me.GetProperty("policy").GetProperty("share").GetString().Should().Be(ShareDefaults.Any);
        me.GetProperty("policy").GetProperty("moveOutOfProject").GetBoolean().Should().BeTrue();
        me.GetProperty("offlineLeaseHours").GetInt32().Should().Be(OrgSettingsDto.DefaultOfflineLeaseHours);
        me.GetProperty("loginKeyVersion").GetInt32().Should().Be(0);
        me.GetProperty("serverContract").GetInt32().Should().Be(ContractVersion.Current);
    }
}
