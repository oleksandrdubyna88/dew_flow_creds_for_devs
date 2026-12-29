using System.Net;
using FluentAssertions;

namespace CredVaultServer.Tests;

public sealed class DataDirCheckTests
{
    private const string Mounts =
        "sysfs /sys sysfs rw 0 0\n"
        + "/dev/sda1 / ext4 rw,relatime 0 0\n"
        + "nas:/export/vault /mnt/vault nfs4 rw,vers=4.2 0 0\n"
        + "//fileserver/share /mnt/smb cifs rw 0 0\n"
        + "/dev/sdb1 /mnt/local\\040disk ext4 rw 0 0\n";

    [Fact]
    public void AUncPathIsRefused_ANetworkMountIsRefused_TheOverrideAllowsBoth()
    {
        DataDirCheck.Judge(@"\\nas\vault", allowNetwork: false, () => null).Should().Contain("UNC");
        DataDirCheck.Judge("/mnt/vault/data", allowNetwork: false, () => Mounts).Should().Contain("nfs4").And.Contain(DataDirCheck.OverrideKey);
        DataDirCheck.Judge("/var/lib/cred-vault", allowNetwork: false, () => Mounts).Should().BeNull();
        DataDirCheck.Judge("/var/lib/cred-vault", allowNetwork: false, () => null).Should().BeNull("no mount table, no verdict beyond UNC");
        DataDirCheck.Judge(@"\\nas\vault", allowNetwork: true, () => null).Should().BeNull();
        DataDirCheck.Judge("/mnt/vault/data", allowNetwork: true, () => Mounts).Should().BeNull();
    }

    // The whole-server half of this check — a UNC data dir stops the real Program, and says so in the run's
    // log — moved to StartupGuardTests on 2026-10-12, when a refusal stopped being an exception the factory
    // could catch (research/PLAN_server_startup_refusal_is_logged.md). It also joins the server collection
    // there, which it never did here although it set the same process-wide variables.
}

[Collection(ServerCollection.Name)]
public sealed class MetricsEndpointTests
{
    private const string Cto = "cto@example.com";
    private const string Lead = "lead@example.com";
    private const string Devops = "devops@example.com";

    private static VaultServer Server() => new(new Dictionary<string, string?>
    {
        ["Vault__CorpRecovery__OfficerEmails"] = $"{Cto},{Lead},{Devops}",
        ["Vault__CorpRecovery__Threshold"] = "2",
    });

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task AMemberIsStillRefused_AnAnonymousCallerToo()
    {
        // The security-relevant half of opening the gate: an administrator gets in, a member does not.
        // The assertions are byte-identical to the ones this test carried when the gate was
        // officer-only, and that is the point of keeping it rather than rewriting it.
        using var server = Server();
        using var member = server.ClientFor("alice@example.com");
        (await member.GetAsync("/api/metrics", Ct)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        using var nobody = server.CreateClient();
        (await nobody.GetAsync("/api/metrics", Ct)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }
}
