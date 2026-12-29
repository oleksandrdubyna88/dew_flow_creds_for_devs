using System.Text.Json;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// Corporate recovery, server side, phase one: the operator's roster, the guard that turns the
/// feature off on a roster which can never reach quorum, and the endpoint that tells every
/// account on the server what it is subject to.
/// </summary>
[Collection(ServerCollection.Name)]
public sealed class OrgRecoveryConfigTests
{
    private const string Officers = "cto@example.com,lead@example.com,devops@example.com";

    private static string Alice => $"alice@{VaultServer.Domain}";

    private static Dictionary<string, string?> WithRoster(string officers, string threshold = "2") =>
        new()
        {
            ["Vault__CorpRecovery__OfficerEmails"] = officers,
            ["Vault__CorpRecovery__Threshold"] = threshold,
        };

    private static async Task<JsonElement> ConfigFor(VaultServer server, string email)
    {
        using var client = server.ClientFor(email);
        var body = await client.GetStringAsync(
            "/api/org-recovery/config", TestContext.Current.CancellationToken);
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    /// <summary>
    /// Start a server on a roster that cannot reach quorum and ask it what it thinks it has.
    ///
    /// <para>The point of the helper is that constructing the server is expected to WORK.
    /// Corporate recovery is one optional feature among many; a typo in its roster must not
    /// take ordinary vault sync down with it, on a server where nothing has been enrolled
    /// yet. The property that has to survive is narrower and is what these tests assert: a
    /// roster that cannot be assembled never becomes something a client can enrol against.</para>
    /// </summary>
    private static async Task<JsonElement> ConfigDespite(Dictionary<string, string?> overrides)
    {
        using var server = new VaultServer(overrides);
        return await ConfigFor(server, Alice);
    }

    [Fact]
    public async Task AConfiguredRosterIsVisibleToEveryAccount_NotOnlyToOfficers()
    {
        // The transparency requirement, and the reason this endpoint is not officer-only:
        // every account on a server with a roster is enrolled automatically, and somebody
        // whose secrets a quorum of named colleagues can recover is entitled to know it and to
        // know which colleagues. A silent escrow is a backdoor by shape.
        using var server = new VaultServer(WithRoster(Officers));

        var seenByOrdinaryUser = await ConfigFor(server, Alice);

        seenByOrdinaryUser.GetProperty("enabled").GetBoolean().Should().BeTrue();
        seenByOrdinaryUser.GetProperty("officerEmails")
            .EnumerateArray().Select(e => e.GetString())
            .Should().BeEquivalentTo("cto@example.com", "lead@example.com", "devops@example.com");
        seenByOrdinaryUser.GetProperty("threshold").GetInt32().Should().Be(2);
    }

    [Fact]
    public async Task TheRosterFingerprintIgnoresOrderAndChangesWithMembership()
    {
        // What clients pin. The order two operators write the same three addresses in is not a
        // change and must not read as one; adding a fourth officer IS a change and must.
        using var asWritten = new VaultServer(WithRoster(Officers));
        var first = (await ConfigFor(asWritten, Alice)).GetProperty("rosterFingerprint").GetString();
        asWritten.Dispose();

        using var reordered = new VaultServer(
            WithRoster("devops@example.com,cto@example.com,lead@example.com"));
        var second = (await ConfigFor(reordered, Alice)).GetProperty("rosterFingerprint").GetString();
        reordered.Dispose();

        using var extended = new VaultServer(WithRoster($"{Officers},cfo@example.com"));
        var third = (await ConfigFor(extended, Alice)).GetProperty("rosterFingerprint").GetString();

        first.Should().NotBeNullOrEmpty();
        second.Should().Be(first, "the order the same officers were written in is not a change");
        third.Should().NotBe(first, "a new officer is a change every client must be able to see");
    }

    [Fact]
    public async Task TheThresholdIsBoundIntoTheFingerprintToo()
    {
        // Lowering the threshold weakens every vault on the server without touching the
        // roster. It has to be as visible as adding a person.
        using var strict = new VaultServer(WithRoster(Officers, "3"));
        var atThree = (await ConfigFor(strict, Alice)).GetProperty("rosterFingerprint").GetString();
        strict.Dispose();

        using var loose = new VaultServer(WithRoster(Officers, "2"));
        var atTwo = (await ConfigFor(loose, Alice)).GetProperty("rosterFingerprint").GetString();

        atThree.Should().NotBe(atTwo);
    }

    [Fact]
    public async Task DuplicatesAndCasingDoNotInflateTheRosterPastTheMinimum()
    {
        // Three entries that are two people would pass a naive count and leave a 2-of-2 in
        // disguise — the exact shape the minimum is there to refuse.
        var config = await ConfigDespite(
            WithRoster("CTO@example.com,cto@example.com,lead@example.com"));

        config.GetProperty("enabled").GetBoolean().Should().BeFalse();
    }

    [Fact]
    public void AnUnreachableThresholdSaysSo()
    {
        var tooLow = OrgRecoveryConfig.Read(["a@x.com", "b@x.com", "c@x.com"], 1);
        var tooHigh = OrgRecoveryConfig.Read(["a@x.com", "b@x.com", "c@x.com"], 4);

        tooLow.Enabled.Should().BeFalse();
        tooLow.Misconfiguration.Should().Contain("outside 2..3");
        tooHigh.Enabled.Should().BeFalse();
        tooHigh.Misconfiguration.Should().Contain("outside 2..3");
    }
}
