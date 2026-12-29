using System.Net;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// Who passes <c>RequireAdmin</c>, probed through the route it guards, <c>GET /api/org/members</c>.
/// An officer passes unconditionally — the roster is the operator's own list; a registry admin passes
/// by their record; everybody else, and every server with corp mode off, meets ONE <c>403</c>. A record
/// this build cannot read is refused too, never guessed at: the plan round's escalation, one gate later.
/// </summary>
[Collection(ServerCollection.Name)]
public sealed class OrgAdminGateTests
{
    private static string Alice => $"alice@{VaultServer.Domain}";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static Task<HttpResponseMessage> ListAsync(HttpClient client) => client.GetAsync("/api/org/members", Ct);

    [Fact]
    public async Task AMemberIs403WithAJsonReason()
    {
        using var server = Corp.Server();
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);

        var response = await ListAsync(alice);

        (await Corp.RefusalAsync(response, HttpStatusCode.Forbidden)).Should().NotBeNullOrWhiteSpace();
    }
}
