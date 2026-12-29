using System.Net;
using System.Text.Json;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// <c>GET /api/org/events</c> over the wire: who sees whose rows, and what each refusal says.
/// </summary>
/// <remarks>
/// The rows are put on disk by the endpoints that own them — a project created, a role changed — so
/// the reader is exercised against what the server actually writes rather than against a fixture
/// somebody typed. The one guarantee worth naming twice is the scoped one: a member asking for a
/// colleague BY NAME must get their own rows, never an error and never the colleague's.
/// </remarks>
[Collection(ServerCollection.Name)]
public sealed class OrgEventsEndpointTests
{
    private static string Alice => $"alice@{VaultServer.Domain}";

    private static string Bob => $"bob@{VaultServer.Domain}";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task<JsonElement> PageAsync(HttpClient client, string query = "")
    {
        var response = await client.GetAsync("/api/org/events" + query, Ct);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(Ct)).RootElement.Clone();
    }

    private static IReadOnlyList<string?> Subjects(JsonElement page) =>
        [.. page.GetProperty("items").EnumerateArray().Select(row => row.GetProperty("subject").GetString())];

    /// <summary>Two rows about Alice and one about Bob, written by the routes that own them.</summary>
    private static async Task SeedAsync(VaultServer server)
    {
        using var cto = server.ClientFor(Corp.Cto);
        (await Corp.SetMemberAsync(cto, Alice, role: MemberRole.Dev)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await Corp.SetMemberAsync(cto, Bob, role: MemberRole.Member)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await Corp.SetActiveAsync(cto, Alice, active: false)).StatusCode.Should().Be(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task AMemberSeesOnlyRowsThatNameThem()
    {
        using var server = Corp.Server();
        await SeedAsync(server);
        using var bob = server.ClientFor(Bob);

        var page = await PageAsync(bob);

        Subjects(page).Should().OnlyContain(subject => subject == Bob);
        Subjects(page).Should().NotBeEmpty("their own rows are theirs to read");
    }

    [Fact]
    public async Task AMemberAskingForAColleagueByNameGetsTheirOwnRowsNotTheColleaguesAndNotAnError()
    {
        // The scope is a parameter of the query the reader applies BEFORE any filter, so a filter can
        // only narrow it. Asking by name for somebody they share no row with is an empty page.
        using var server = Corp.Server();
        await SeedAsync(server);
        using var bob = server.ClientFor(Bob);

        var byPerson = await PageAsync(bob, $"?person={Uri.EscapeDataString(Alice)}");
        var byActor = await PageAsync(bob, $"?actor={Uri.EscapeDataString(Corp.Cto)}");

        byPerson.GetProperty("items").GetArrayLength().Should().Be(0, "no row names both of them");
        Subjects(byActor).Should().OnlyContain(subject => subject == Bob, "the admin acted on both, and Bob may see only his own");
    }
}
