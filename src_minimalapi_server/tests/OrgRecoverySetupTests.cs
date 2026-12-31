using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// The setup ceremony, server side: one sealed Shamir share per officer, an acknowledgement
/// that means "stored durably", and a key that may only be published once every officer has
/// answered.
/// </summary>
[Collection(ServerCollection.Name)]
public sealed class OrgRecoverySetupTests
{
    private const string Cto = "cto@example.com";
    private const string Lead = "lead@example.com";
    private const string Devops = "devops@example.com";
    private const string Officers = $"{Cto},{Lead},{Devops}";

    private static string Outsider => $"alice@{VaultServer.Domain}";

    private static VaultServer Server() => new(new Dictionary<string, string?>
    {
        ["Vault__CorpRecovery__OfficerEmails"] = Officers,
        ["Vault__CorpRecovery__Threshold"] = "2",
    });

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>A well-formed sealed share. The server never opens it; it checks the shape.</summary>
    private static object Invite(string setupId, string toEmail, int shareIndex) => new
    {
        setupId,
        toEmail,
        shareIndex,
        threshold = 2,
        totalShares = 3,
        salt = Convert.ToBase64String(new byte[16]),
        iv = Convert.ToBase64String(new byte[12]),
        tag = Convert.ToBase64String(new byte[16]),
        data = Convert.ToBase64String(new byte[48]),
    };

    /// <summary>32 raw bytes, base64 — the shape of an X25519 public key.</summary>
    private static string PublicKey(byte fill = 7) =>
        Convert.ToBase64String(Enumerable.Repeat(fill, 32).ToArray());

    private static async Task<string> SendInvitesAsync(VaultServer server, string setupId)
    {
        using var cto = server.ClientFor(Cto);
        var index = 1;
        foreach (var officer in new[] { Cto, Lead, Devops })
        {
            var posted = await cto.PostAsJsonAsync(
                "/api/org-recovery/invites", Invite(setupId, officer, index++), Ct);
            posted.StatusCode.Should().Be(HttpStatusCode.Created, $"the invite for {officer}");
        }
        return setupId;
    }

    private static async Task AckAllAsync(VaultServer server)
    {
        foreach (var officer in new[] { Cto, Lead, Devops })
        {
            using var client = server.ClientFor(officer);
            var inbox = await client.GetStringAsync("/api/org-recovery/invites", Ct);
            using var parsed = JsonDocument.Parse(inbox);
            foreach (var item in parsed.RootElement.EnumerateArray())
            {
                var id = item.GetProperty("id").GetString();
                var acked = await client.PostAsync($"/api/org-recovery/invites/{id}/ack", null, Ct);
                acked.StatusCode.Should().Be(HttpStatusCode.NoContent);
            }
        }
    }

    // ---------------------------------------------------------------- who may act

    [Fact]
    public async Task SomebodyOffTheRosterCannotTouchTheCeremonyAtAll()
    {
        // Not because the payloads are readable — they are opaque — but because these are the
        // levers: a stranger who can post an invite seats their own share where a real
        // officer's belongs, and the quorum silently includes them.
        using var server = Server();
        using var outsider = server.ClientFor(Outsider);

        var posted = await outsider.PostAsJsonAsync(
            "/api/org-recovery/invites", Invite(Guid.NewGuid().ToString(), Lead, 1), Ct);
        var listed = await outsider.GetAsync("/api/org-recovery/invites", Ct);

        posted.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        listed.StatusCode.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task AShareMayNotBeSentToSomebodyOutsideTheRoster()
    {
        // Without this an officer could seat a share with an accomplice the operator never
        // named, and a 2-of-3 would quietly become something they control alone.
        using var server = Server();
        using var cto = server.ClientFor(Cto);

        var posted = await cto.PostAsJsonAsync(
            "/api/org-recovery/invites", Invite(Guid.NewGuid().ToString(), Outsider, 1), Ct);

        posted.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await posted.Content.ReadAsStringAsync(Ct)).Should().Contain("not a recovery officer");
    }

    // ---------------------------------------------------------------- delivery

    [Fact]
    public async Task AnInviteReachesItsOfficerAndNobodyElse()
    {
        using var server = Server();
        var setupId = await SendInvitesAsync(server, Guid.NewGuid().ToString());

        using var lead = server.ClientFor(Lead);
        var leadsInbox = await lead.GetStringAsync("/api/org-recovery/invites", Ct);
        using var parsed = JsonDocument.Parse(leadsInbox);

        parsed.RootElement.GetArrayLength().Should().Be(1);
        var invite = parsed.RootElement[0];
        invite.GetProperty("toEmail").GetString().Should().Be(Lead);
        invite.GetProperty("setupId").GetString().Should().Be(setupId);
        invite.GetProperty("shareIndex").GetInt32().Should().Be(2);
    }

    [Fact]
    public async Task AcknowledgingRemovesItFromTheInboxAndCannotBeDoneForSomebodyElse()
    {
        using var server = Server();
        await SendInvitesAsync(server, Guid.NewGuid().ToString());

        using var lead = server.ClientFor(Lead);
        var inbox = await lead.GetStringAsync("/api/org-recovery/invites", Ct);
        using var parsed = JsonDocument.Parse(inbox);
        var id = parsed.RootElement[0].GetProperty("id").GetString();

        // Another officer holding the id has nothing to reach it with: the path names no owner.
        using var devops = server.ClientFor(Devops);
        (await devops.PostAsync($"/api/org-recovery/invites/{id}/ack", null, Ct))
            .StatusCode.Should().Be(HttpStatusCode.NotFound);

        (await lead.PostAsync($"/api/org-recovery/invites/{id}/ack", null, Ct))
            .StatusCode.Should().Be(HttpStatusCode.NoContent);
        var after = await lead.GetStringAsync("/api/org-recovery/invites", Ct);
        JsonDocument.Parse(after).RootElement.GetArrayLength().Should().Be(0);
    }

    // ---------------------------------------------------------------- publishing

    [Fact]
    public async Task PublishingBeforeEveryoneHasAnsweredIsRefused()
    {
        // A key whose quorum cannot be assembled is recoverable-LOOKING and not recoverable,
        // which is the worst of the three possible states.
        using var server = Server();
        var setupId = await SendInvitesAsync(server, Guid.NewGuid().ToString());
        using var cto = server.ClientFor(Cto);

        var published = await cto.PostAsJsonAsync(
            "/api/org-recovery/setup",
            new { setupId, orgPublicKey = PublicKey(), rosterFingerprint = "" },
            Ct);

        published.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await published.Content.ReadAsStringAsync(Ct)).Should().Contain("have not acknowledged");
    }

    [Fact]
    public async Task OnceEveryoneHasAnsweredTheKeyPublishesAndTheConfigTurnsUsable()
    {
        using var server = Server();
        var setupId = await SendInvitesAsync(server, Guid.NewGuid().ToString());
        await AckAllAsync(server);
        using var cto = server.ClientFor(Cto);

        var published = await cto.PostAsJsonAsync(
            "/api/org-recovery/setup",
            new { setupId, orgPublicKey = PublicKey(), rosterFingerprint = "" },
            Ct);

        published.StatusCode.Should().Be(HttpStatusCode.OK);

        // And every account — not only officers — now sees a usable configuration.
        using var alice = server.ClientFor(Outsider);
        var config = JsonDocument.Parse(
            await alice.GetStringAsync("/api/org-recovery/config", Ct)).RootElement;
        config.GetProperty("setupComplete").GetBoolean().Should().BeTrue();
        config.GetProperty("orgPublicKey").GetString().Should().Be(PublicKey());
        config.GetProperty("orgPublicKeyFingerprint").GetString().Should().NotBeNullOrEmpty();
        config.GetProperty("publishedAt").GetInt64().Should().BeGreaterThan(0);
    }

    [Fact]
    public async Task TheConfigNamesThePublishedSetup_AndASecondOneThatIsNotPublishedDoesNotChangeIt()
    {
        // An officer may hold a share of each, and uses the one of this id (#554).
        using var server = Server();
        using var cto = server.ClientFor(Cto);
        async Task<string?> Named() =>
            JsonDocument.Parse(await cto.GetStringAsync("/api/org-recovery/config", Ct)).RootElement.GetProperty("setupId").GetString();

        var first = await SendInvitesAsync(server, Guid.NewGuid().ToString());
        await AckAllAsync(server);
        (await Named()).Should().BeEmpty("nothing is published yet");
        (await cto.PostAsJsonAsync("/api/org-recovery/setup", new { setupId = first, orgPublicKey = PublicKey(), rosterFingerprint = "" }, Ct))
            .StatusCode.Should().Be(HttpStatusCode.OK);

        await SendInvitesAsync(server, Guid.NewGuid().ToString());
        await AckAllAsync(server);

        (await Named()).Should().Be(first);
    }

    [Fact]
    public async Task RepublishingTheSameCeremonyIsIdempotent_ButSwappingItsKeyIsRefused()
    {
        // A retry after a dropped response must succeed. The same ceremony offering a DIFFERENT
        // key is not a retry, it is a swap, and it is the attack this endpoint has to refuse.
        using var server = Server();
        var setupId = await SendInvitesAsync(server, Guid.NewGuid().ToString());
        await AckAllAsync(server);
        using var cto = server.ClientFor(Cto);
        var body = new { setupId, orgPublicKey = PublicKey(), rosterFingerprint = "" };

        (await cto.PostAsJsonAsync("/api/org-recovery/setup", body, Ct))
            .StatusCode.Should().Be(HttpStatusCode.OK);
        (await cto.PostAsJsonAsync("/api/org-recovery/setup", body, Ct))
            .StatusCode.Should().Be(HttpStatusCode.OK, "a retry is idempotent");

        var swapped = await cto.PostAsJsonAsync(
            "/api/org-recovery/setup",
            new { setupId, orgPublicKey = PublicKey(9), rosterFingerprint = "" },
            Ct);

        swapped.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await swapped.Content.ReadAsStringAsync(Ct)).Should().Contain("already published a different key");
    }

    [Fact]
    public async Task ACeremonyThatInvitedFewerOfficersThanTheRosterCannotPublish()
    {
        // The other half of the same hole: invite ONE officer, let them acknowledge, and the
        // "nobody pending" test passes with a two-thirds-empty quorum.
        using var server = Server();
        var setupId = Guid.NewGuid().ToString();
        using var cto = server.ClientFor(Cto);
        (await cto.PostAsJsonAsync("/api/org-recovery/invites", Invite(setupId, Cto, 1), Ct))
            .StatusCode.Should().Be(HttpStatusCode.Created);

        var inbox = await cto.GetStringAsync("/api/org-recovery/invites", Ct);
        using var parsed = JsonDocument.Parse(inbox);
        await cto.PostAsync(
            $"/api/org-recovery/invites/{parsed.RootElement[0].GetProperty("id").GetString()}/ack", null, Ct);

        var published = await cto.PostAsJsonAsync(
            "/api/org-recovery/setup",
            new { setupId, orgPublicKey = PublicKey(), rosterFingerprint = "" },
            Ct);

        published.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await published.Content.ReadAsStringAsync(Ct)).Should().Contain("1 of 3");
    }

    [Fact]
    public async Task OnlyTheOfficerWhoRanTheCeremonyMayPublishItsKey()
    {
        // Otherwise a second officer waits for somebody else's ceremony to complete and
        // publishes THEIR key against it, inheriting a legitimately-assembled quorum.
        using var server = Server();
        var setupId = await SendInvitesAsync(server, Guid.NewGuid().ToString());
        await AckAllAsync(server);
        using var lead = server.ClientFor(Lead);

        var published = await lead.PostAsJsonAsync(
            "/api/org-recovery/setup",
            new { setupId, orgPublicKey = PublicKey(9), rosterFingerprint = "" },
            Ct);

        published.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await published.Content.ReadAsStringAsync(Ct)).Should().Contain("did not run that ceremony");
    }

    // ---------------------------------------------------------------- what an acknowledgement is

    private static async Task<HttpResponseMessage> PublishAsync(VaultServer server, string setupId)
    {
        using var cto = server.ClientFor(Cto);
        return await cto.PostAsJsonAsync(
            "/api/org-recovery/setup", new { setupId, orgPublicKey = PublicKey(), rosterFingerprint = "" }, Ct);
    }

    /// <summary>What the 72-hour sweep does, without the wait.</summary>
    private static Task SweepAllInvitesAsync(VaultServer server) =>
        new OrgRecoveryStore(server.DataDir).PruneInvitesOlderThanAsync(TimeSpan.FromHours(-1), Ct);

    private static async Task AckOldestAsync(VaultServer server, string officer, string setupId)
    {
        using var client = server.ClientFor(officer);
        using var inbox = JsonDocument.Parse(await client.GetStringAsync("/api/org-recovery/invites", Ct));
        var id = inbox.RootElement.EnumerateArray()
            .First(item => item.GetProperty("setupId").GetString() == setupId).GetProperty("id").GetString();
        (await client.PostAsync($"/api/org-recovery/invites/{id}/ack", null, Ct))
            .StatusCode.Should().Be(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task AnInviteTheSweepDeletedIsNotAnAcknowledgement()
    {
        using var server = Server();
        var nobodyAnswered = await SendInvitesAsync(server, Guid.NewGuid().ToString());
        await SweepAllInvitesAsync(server);
        (await PublishAsync(server, nobodyAnswered)).StatusCode.Should().Be(HttpStatusCode.Conflict);

        // A replacement counts instead of what was acknowledged before it: another share was sent, and nobody stored it.
        var replaced = await SendInvitesAsync(server, Guid.NewGuid().ToString());
        await AckAllAsync(server);
        using var cto = server.ClientFor(Cto);
        await cto.PostAsJsonAsync("/api/org-recovery/invites", Invite(replaced, Lead, 2), Ct);
        await SweepAllInvitesAsync(server);
        var status = await cto.GetStringAsync($"/api/org-recovery/invites/status?setupId={replaced}", Ct);
        status.Should().Contain(Lead).And.NotContain(Devops);
        (await PublishAsync(server, replaced)).StatusCode.Should().Be(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task AcceptingALaterSetUpTakesBackTheWordForAnEarlierOneAndItsInvite()
    {
        // An officer's vault keeps one share: storing the later one overwrote the earlier.
        using var server = Server();
        var first = await SendInvitesAsync(server, Guid.NewGuid().ToString());
        await AckOldestAsync(server, Cto, first);
        await AckOldestAsync(server, Lead, first);
        var second = await SendInvitesAsync(server, Guid.NewGuid().ToString());
        await AckOldestAsync(server, Lead, second);
        await AckOldestAsync(server, Devops, second);

        // Devops never answered the first one; the invite would only overwrite the share just stored.
        using var devops = server.ClientFor(Devops);
        (await devops.GetStringAsync("/api/org-recovery/invites", Ct)).Should().Be("[]");
        using var cto = server.ClientFor(Cto);
        (await cto.GetStringAsync($"/api/org-recovery/invites/status?setupId={first}", Ct))
            .Should().Contain(Lead).And.Contain(Devops);
        (await PublishAsync(server, first)).StatusCode.Should().Be(HttpStatusCode.Conflict);

        await AckOldestAsync(server, Cto, second);
        (await PublishAsync(server, second)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task ALateAnswerLeavesTheOfficerCountedNowhereHoweverOftenItIsRepeated()
    {
        using var owned = DarwinLayout.FreshOwnedScope();
        var store = new OrgRecoveryStore(owned.Dir("recovery"));
        EscrowInviteItem InviteOf(string setupId) => new() { SetupId = setupId, FromEmail = Cto, ToEmail = Lead };
        var (first, second) = (InviteOf(Guid.NewGuid().ToString()), InviteOf(Guid.NewGuid().ToString()));
        await store.SendInviteAsync(first, Ct);
        await store.SendInviteAsync(second, Ct);
        Task<IReadOnlyList<string>> PendingOf(EscrowInviteItem invite) => store.PendingOfficersAsync(invite.SetupId, [Lead], Ct);

        // The sweep deleted the file while the PIN was typed: the share is stored all the same, over the one before.
        (await store.AcknowledgeInviteAsync(Lead, first.Id, Ct)).Should().BeTrue();
        await store.PruneInvitesOlderThanAsync(TimeSpan.FromHours(-1), Ct);
        (await store.AcknowledgeInviteAsync(Lead, second.Id, Ct)).Should().BeTrue();
        (await store.AcknowledgeInviteAsync(Lead, second.Id, Ct)).Should().BeTrue("a retry after a lost response");
        (await PendingOf(first)).Should().Equal(Lead);
        (await PendingOf(second)).Should().BeEmpty();

        // The answer for the FIRST arrives again, late: which share the vault holds is unknown, and repeating either answer
        // does not make it known.
        foreach (var late in new[] { first, first, second, first })
        {
            await store.AcknowledgeInviteAsync(Lead, late.Id, Ct);
            (await PendingOf(first)).Should().Equal(Lead);
            (await PendingOf(second)).Should().Equal(Lead);
        }

        // A replaced invite whose file is gone may still be the share that was stored last.
        var (replaced, fresh) = (InviteOf(first.SetupId), InviteOf(first.SetupId));
        await store.SendInviteAsync(replaced, Ct);
        await store.SendInviteAsync(fresh, Ct);
        (await store.AcknowledgeInviteAsync(Lead, fresh.Id, Ct)).Should().BeTrue();
        (await PendingOf(first)).Should().BeEmpty("a fresh invite settles the doubt");
        (await store.AcknowledgeInviteAsync(Lead, replaced.Id, Ct)).Should().BeFalse();
        (await PendingOf(first)).Should().Equal(Lead);
    }

    [Fact]
    public async Task OfficersWhoAnswerAtTheSameMomentAllCount_AndARecordOfAnOlderServerCountsNobody()
    {
        using var owned = DarwinLayout.FreshOwnedScope();
        var dir = owned.Dir("recovery");
        var store = new OrgRecoveryStore(dir);
        var officers = Enumerable.Range(0, 16).Select(n => $"officer{n}@example.com").ToArray();
        var setupId = Guid.NewGuid().ToString();
        var invites = officers.Select(to => new EscrowInviteItem { SetupId = setupId, FromEmail = Cto, ToEmail = to }).ToArray();
        foreach (var invite in invites)
        {
            await store.SendInviteAsync(invite, Ct);
        }

        await Task.WhenAll(invites.Select(i => Task.Run(() => store.AcknowledgeInviteAsync(i.ToEmail, i.Id, Ct), Ct)));
        (await store.PendingOfficersAsync(setupId, officers, Ct)).Should().BeEmpty();

        var older = Guid.NewGuid().ToString();
        await File.WriteAllTextAsync(
            Path.Combine(dir, "org-recovery", "ceremonies", older + ".json"),
            $$"""{"setupId":"{{older}}","initiatorEmail":"{{Cto}}","invited":["{{officers[0]}}"],"startedAt":1}""",
            Ct);
        (await store.PendingOfficersAsync(older, officers, Ct)).Should().Equal(officers);
        var late = new EscrowInviteItem { SetupId = older, FromEmail = Cto, ToEmail = officers[0] };
        await store.AppendInviteAsync(late, Ct);
        (await store.AcknowledgeInviteAsync(officers[0], late.Id, Ct)).Should().BeTrue();
        (await store.PendingOfficersAsync(older, officers, Ct)).Should().Equal(officers);
    }
}
