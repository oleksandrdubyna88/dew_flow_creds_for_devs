using CredsForDevs.Tests.Leftovers;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// The store on its own, where the guarantees that have no HTTP shape live: that a key this server
/// cannot read is never replaced, that two processes on one volume cannot mint two keys for one person,
/// and that nothing about the key material ever reaches a log line.
/// </summary>
public sealed class LoginKeyStoreTests : IDisposable
{
    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    private const string Alice = "alice@example.com";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static byte[] Kek(byte seed) => [.. Enumerable.Range(0, LoginKeyStore.KeyBytes).Select(i => (byte)(i + seed))];

    private string TempDir() => _owned.Dir("login-keys");

    private static string PathFor(string dir, string email) =>
        Path.Combine(dir, "org", "login-keys", VaultStore.KeyFor(email) + ".bin");

    private static (LoginKeyStore Store, CapturingLogger<LoginKeyStore> Log) StoreIn(string dir, byte seed = 1)
    {
        var log = new CapturingLogger<LoginKeyStore>();
        return (new LoginKeyStore(dir, Kek(seed), log), log);
    }

    [Fact]
    public async Task NoLogLineEverCarriesTheKeyMaterial()
    {
        // The first feature in this server that could break the no-secrets-in-logs property by accident.
        // The positive control matters as much as the assertion: a run that logged NOTHING would pass the
        // second half for the wrong reason.
        var dir = TempDir();
        var (store, log) = StoreIn(dir);

        var minted = await store.GetOrCreateAsync(Alice, Ct);
        await store.RemoveAsync(Alice, Ct);

        var text = string.Join("\n", log.Entries.Select(e => e.Message));
        text.Should().Contain("login key issued for alice@example.com", "the positive control");
        text.Should().Contain("login key removed for alice@example.com");
        text.Should().NotContain(Convert.ToBase64String(minted.Key));
        text.Should().NotContain(Convert.ToHexString(minted.Key));
        text.Should().Contain(minted.Fingerprint, "the fingerprint is a public name, and identifies the key in the log");
    }

    [Fact]
    public async Task AKeyThatWillNotDecryptIsNeverReplaced()
    {
        // The plan round's blocking finding, and the worst thing this store could do: a KEK changed by a
        // restore or a typo must not mint a SECOND key while the person's vault stays sealed to the first.
        var dir = TempDir();
        var (first, _) = StoreIn(dir, seed: 1);
        await first.GetOrCreateAsync(Alice, Ct);
        var sealedBytes = await File.ReadAllBytesAsync(PathFor(dir, Alice), Ct);

        var (underAnotherKek, log) = StoreIn(dir, seed: 2);
        var result = await underAnotherKek.GetOrCreateAsync(Alice, Ct);

        result.Status.Should().Be(LoginKeyLookup.Unreadable);
        result.Key.Should().BeEmpty();
        (await File.ReadAllBytesAsync(PathFor(dir, Alice), Ct)).Should().Equal(sealedBytes, "nothing was rewritten");
        log.Errors.Should().ContainSingle().Which.Should().Contain("NOTHING is minted");
    }

    [Fact]
    public async Task ValidJsonWithNoFieldsIsUnreadableAndMintsNothing()
    {
        var dir = TempDir();
        var (store, _) = StoreIn(dir);
        await store.GetOrCreateAsync(Alice, Ct);
        var before = await File.ReadAllBytesAsync(PathFor(dir, Alice), Ct);
        await File.WriteAllTextAsync(PathFor(dir, Alice), "{}", Ct);

        (await store.GetOrCreateAsync(Alice, Ct)).Status.Should().Be(LoginKeyLookup.Unreadable);
        (await File.ReadAllTextAsync(PathFor(dir, Alice), Ct)).Should().Be("{}", "nothing was minted over it");
        before.Should().NotBeEmpty("the premise: there was a real key here");
    }

    [Fact]
    public async Task TwoStoresOverOneDirectoryMintOneKey()
    {
        // Two server processes on one volume — a rolling restart, or a second container — share the disk
        // and nothing else. The in-memory stripe says nothing about that, so the write is a
        // create-if-absent and the loser reads the winner's key.
        var dir = TempDir();
        var (first, _) = StoreIn(dir);
        var (second, _) = StoreIn(dir);

        var results = await Task.WhenAll(
            first.GetOrCreateAsync(Alice, Ct),
            second.GetOrCreateAsync(Alice, Ct));

        results[0].Key.Should().Equal(results[1].Key);
        Directory.GetFiles(Path.Combine(dir, "org", "login-keys")).Should().ContainSingle("no temp file is left behind either");
    }
}
