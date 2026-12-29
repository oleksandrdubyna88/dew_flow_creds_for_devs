using System.Net;
using System.Text;
using System.Text.Json;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// What a share leaves in the corporate log: one row when it is sent, one when it leaves the inbox
/// saying which way, one when it is withdrawn, one per share a block takes, and one when it expires.
/// </summary>
/// <remarks>
/// Every assertion reads the row back OUT of the log rather than off a status code, for the reason
/// epic 1 recorded as its sharpest finding: a log nothing is REQUIRED to write to is a log that stays
/// empty until the day somebody needs the history.
/// </remarks>
[Collection(ServerCollection.Name)]
public sealed class ShareEventRowTests
{
    private static string Alice => $"alice@{VaultServer.Domain}";

    private static string Bob => $"bob@{VaultServer.Domain}";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>A distinctive payload, so a test can prove no byte of it reaches the log.</summary>
    private const string SecretMarker = "SECRET-PAYLOAD-NOBODY-MAY-LOG";

    private static string ShareBody(string toEmail, string name = "prod database") =>
        JsonSerializer.Serialize(new ShareRequest
        {
            ToEmail = toEmail,
            EntityName = name,
            EntityKind = "db",
            Salt = Convert.ToBase64String(new byte[16]),
            Iv = Convert.ToBase64String(new byte[12]),
            Tag = Convert.ToBase64String(new byte[16]),
            Data = Convert.ToBase64String(Encoding.UTF8.GetBytes(SecretMarker)),
        }, AppJsonContext.Default.ShareRequest);

    private static async Task<string> SendAsync(VaultServer server, string from, string to, string name = "prod database")
    {
        using var sender = server.ClientFor(from);
        var response = await Corp.PostJsonAsync(sender, "/api/shares", ShareBody(to, name));
        response.StatusCode.Should().Be(HttpStatusCode.Created);
        using var recipient = server.ClientFor(to);
        var inbox = JsonDocument.Parse(await (await recipient.GetAsync("/api/shares", Ct)).Content.ReadAsStringAsync(Ct));
        // BY NAME, never by position: the inbox is a directory listing, whose order is the file
        // system's and not the order things were sent. Taking the last one made two sends return one
        // id, and the second delete then answered 404 — in the full suite only, which is what a
        // guessed value looks like when it is nearly right.
        return inbox.RootElement.EnumerateArray()
            .Single(item => item.GetProperty("entityName").GetString() == name)
            .GetProperty("id").GetString()!;
    }

    [Fact]
    public async Task ASendLeavesOneRowNamingBothPeopleAndTheEntity()
    {
        using var server = Corp.Server();

        var id = await SendAsync(server, Alice, Bob);

        var row = Corp.Rows(server, OrgEventKinds.ShareSent).Should().ContainSingle().Subject;
        row.Actor.Should().Be(Alice, "the sender acted");
        row.Subject.Should().Be(Bob);
        row.ShareId.Should().Be(id);
        row.EntityName.Should().Be("prod database");
        row.EntityKind.Should().Be("db");
        row.Outcome.Should().BeNull("nothing has happened to it yet");
    }

    [Fact]
    public async Task NoByteOfTheSealedPayloadReachesTheLog()
    {
        // The umbrella's invariant, asserted rather than assumed: the row carries a NAME and a KIND,
        // which a share already exposes in plaintext, and never the thing it exists to protect.
        using var server = Corp.Server();

        await SendAsync(server, Alice, Bob);

        var dir = Path.Combine(Corp.OrgDir(server), "events");
        var everyByteOfTheLog = string.Concat(Directory.EnumerateFiles(dir, "*.ndjson").Select(File.ReadAllText));
        everyByteOfTheLog.Should().NotContain(SecretMarker);
        everyByteOfTheLog.Should().NotContain(Convert.ToBase64String(Encoding.UTF8.GetBytes(SecretMarker)));
        everyByteOfTheLog.Should().Contain("prod database", "control: the row this searched IS there");
    }

    [Fact]
    public async Task AWithdrawalLeavesOneRowFromTheSender()
    {
        using var server = Corp.Server();
        var id = await SendAsync(server, Alice, Bob);
        using var alice = server.ClientFor(Alice);

        (await alice.DeleteAsync($"/api/shares/sent/{id}", Ct)).StatusCode.Should().Be(HttpStatusCode.NoContent);

        var row = Corp.Rows(server, OrgEventKinds.ShareWithdrawn).Should().ContainSingle().Subject;
        row.Actor.Should().Be(Alice);
        row.Subject.Should().Be(Bob);
        row.ShareId.Should().Be(id);
    }
}
