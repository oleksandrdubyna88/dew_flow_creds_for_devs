using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// Withdrawal, both directions, at the moment of the block: every pending share TO the blocked person
/// leaves their inbox and the sender's receipt is rewritten carrying a reason; every pending share FROM
/// them leaves every recipient's inbox. And the part the story split found: the hourly sweep must KEEP a
/// receipt carrying a reason — its "still pending" test is "the inbox file exists", and withdrawal deletes
/// exactly that file — or the sender never learns why their share vanished.
/// </summary>
[Collection(ServerCollection.Name)]
public sealed class OrgBlockingWithdrawalTests : IDisposable
{
    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    private static string Alice => $"alice@{VaultServer.Domain}";

    private static string Bob => $"bob@{VaultServer.Domain}";

    private static string Carol => $"carol@{VaultServer.Domain}";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static object Envelope(string toEmail, string entityName = "prod db") =>
        new
        {
            toEmail,
            entityName,
            entityKind = "db",
            salt = Convert.ToBase64String(new byte[16]),
            iv = Convert.ToBase64String(new byte[12]),
            tag = Convert.ToBase64String(new byte[16]),
            data = Convert.ToBase64String(Encoding.UTF8.GetBytes("sealed-payload")),
        };

    private static async Task ShareAsync(HttpClient sender, string toEmail, string entityName = "prod db") =>
        (await sender.PostAsJsonAsync("/api/shares", Envelope(toEmail, entityName), Ct)).StatusCode.Should().Be(HttpStatusCode.Created);

    private static async Task<JsonElement> SentAsync(HttpClient sender) =>
        JsonDocument.Parse(await sender.GetStringAsync("/api/shares/sent", Ct)).RootElement.Clone();

    [Fact]
    public async Task BothDirectionsAreWithdrawnInOneBlockAndAnUnrelatedShareSurvives()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice, "Alice");
        using var bob = server.ClientFor(Bob, "Bob");
        using var carol = server.ClientFor(Carol);
        await Corp.SyncAsync(bob);
        await ShareAsync(alice, Bob, "to bob");
        await ShareAsync(bob, Carol, "from bob");
        await ShareAsync(alice, Carol, "unrelated");

        await Corp.SetActiveAsync(cto, Bob, active: false);

        var carolsInbox = await carol.GetStringAsync("/api/shares", Ct);
        carolsInbox.Should().Contain("unrelated").And.NotContain("from bob");
        var alicesReceipts = (await SentAsync(alice)).EnumerateArray().ToList();
        alicesReceipts.Should().HaveCount(2);
        alicesReceipts.Single(r => r.GetProperty("entityName").GetString() == "to bob").TryGetProperty("withdrawnReason", out _).Should().BeTrue();
        alicesReceipts.Single(r => r.GetProperty("entityName").GetString() == "unrelated").TryGetProperty("withdrawnReason", out _).Should().BeFalse();
    }
}
