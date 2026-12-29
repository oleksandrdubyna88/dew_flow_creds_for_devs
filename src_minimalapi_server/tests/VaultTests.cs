using System.Net;
using System.Text;
using FluentAssertions;

namespace CredVaultServer.Tests;

[Collection(ServerCollection.Name)]
public sealed class VaultTests
{
    private static readonly byte[] Blob =
        Encoding.UTF8.GetBytes("""{"format":"cred-ssh-manager-backup","data":"ciphertext"}""");

    private static string Alice => $"alice@{VaultServer.Domain}";

    private static string Bob => $"bob@{VaultServer.Domain}";

    [Fact]
    public async Task AVaultComesBackByteForByteAsItWasStored()
    {
        using var server = new VaultServer();
        using var alice = server.ClientFor(Alice);

        var put = await alice.PutAsync(
            "/api/vault", new ByteArrayContent(Blob), TestContext.Current.CancellationToken);
        put.StatusCode.Should().Be(HttpStatusCode.NoContent);

        var stored = await alice.GetByteArrayAsync("/api/vault", TestContext.Current.CancellationToken);

        stored.Should().Equal(Blob);
    }

    [Fact]
    public async Task OneCallersVaultIsInvisibleToAnother()
    {
        using var server = new VaultServer();
        using var alice = server.ClientFor(Alice);
        using var bob = server.ClientFor(Bob);

        await alice.PutAsync(
            "/api/vault", new ByteArrayContent(Blob), TestContext.Current.CancellationToken);

        var bobsVault = await bob.GetAsync("/api/vault", TestContext.Current.CancellationToken);

        bobsVault.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task AnEmptyBodyIsRefused()
    {
        using var server = new VaultServer();
        using var alice = server.ClientFor(Alice);

        var response = await alice.PutAsync(
            "/api/vault", new ByteArrayContent([]), TestContext.Current.CancellationToken);

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task DeletingMyAccountRemovesMyVault()
    {
        using var server = new VaultServer();
        using var alice = server.ClientFor(Alice);

        await alice.PutAsync(
            "/api/vault", new ByteArrayContent(Blob), TestContext.Current.CancellationToken);

        var deleted = await alice.DeleteAsync("/api/vault", TestContext.Current.CancellationToken);
        deleted.StatusCode.Should().Be(HttpStatusCode.NoContent);

        var afterwards = await alice.GetAsync("/api/vault", TestContext.Current.CancellationToken);
        afterwards.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    /// <summary>
    /// Alice as a DEVELOPER with her login key minted — the only shape in which a vault is sealed to
    /// S, and therefore the only shape in which losing S while the vault survives matters.
    /// </summary>
    private static async Task<string> ADeveloperWithAKeyAsync(VaultServer server, HttpClient alice, CancellationToken ct)
    {
        using var cto = server.ClientFor(Corp.Cto);
        await Corp.SyncAsync(alice);
        (await Corp.SetMemberAsync(cto, Alice, role: "dev")).StatusCode.Should().Be(HttpStatusCode.OK);
        (await Corp.LoginKeyAsync(alice)).StatusCode.Should().Be(HttpStatusCode.OK);
        await alice.PutAsync("/api/vault", new ByteArrayContent(Blob), ct);
        var loginKey = Corp.LoginKeyPath(server, Alice);
        File.Exists(loginKey).Should().BeTrue("the vault is sealed to a key this server issued");
        return loginKey;
    }

    [Fact]
    public async Task AVaultTheOsWillNotReleaseIsReportedAndKeepsItsLoginKey()
    {
        // Audit 2026-09-09, finding #4. `DeleteEverythingFor` swallowed a locked file and returned
        // void, so the endpoint carried on and removed the login key S — and on a corporate server
        // every developer wrap is sealed to S, which makes a vault that outlives its key a vault
        // nobody can OPEN. The helper for exactly this failure already existed and was applied to
        // five sibling paths; never to the vault itself.
        using var server = Corp.Server();
        using var alice = server.ClientFor(Alice);
        var ct = TestContext.Current.CancellationToken;
        var loginKey = await ADeveloperWithAKeyAsync(server, alice, ct);
        var vault = Path.Combine(server.DataDir, "vaults", VaultStore.KeyFor(Alice) + ".bin");

        HttpResponseMessage refused;
        using (Corp.Undeletable(vault))
        {
            refused = await alice.DeleteAsync("/api/vault", ct);
        }

        refused.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable, "the delete did not happen");
        File.Exists(vault).Should().BeTrue();
        File.Exists(loginKey).Should().BeTrue("a vault that outlives its key is a vault nobody can open");
        File.Exists(Corp.RecordPath(server, Alice)).Should().BeTrue("nothing else was removed either");
    }

    [Fact]
    public async Task AWriteCannotSlipBetweenTheVaultDeleteAndTheKeyRemoval()
    {
        // Raised by the review gate against the first version of this plan, which released the
        // per-person gate when the vault deletion returned. A PUT landing in that window recreates
        // the vault, and the endpoint then removes S from underneath it — the same "a vault nobody
        // can open" outcome, arriving by a different door. The pair is indivisible now: the gate is
        // held from the vault delete through the key removal.
        using var server = Corp.Server();
        using var alice = server.ClientFor(Alice);
        var ct = TestContext.Current.CancellationToken;
        await ADeveloperWithAKeyAsync(server, alice, ct);
        var gate = VaultStore.GateFor(VaultStore.KeyFor(Alice));

        // Hold the gate, start the delete, and assert what the VAULT is doing — not merely that the
        // request has not finished. The first version of this test asserted the latter and passed
        // against the unfixed code, because the endpoint already blocked further down, on the member
        // record's own gate, long after the vault had been deleted ungated.
        var vault = Path.Combine(server.DataDir, "vaults", VaultStore.KeyFor(Alice) + ".bin");
        await gate.WaitAsync(ct);
        Task<HttpResponseMessage> delete;
        try
        {
            delete = alice.DeleteAsync("/api/vault", ct);
            await Task.Delay(TimeSpan.FromMilliseconds(250), ct);
            File.Exists(vault).Should().BeTrue("the vault delete itself must wait for the per-person gate");
        }
        finally
        {
            gate.Release();
        }

        (await delete).StatusCode.Should().Be(HttpStatusCode.NoContent);
        File.Exists(Corp.LoginKeyPath(server, Alice)).Should().BeFalse();
    }
}
