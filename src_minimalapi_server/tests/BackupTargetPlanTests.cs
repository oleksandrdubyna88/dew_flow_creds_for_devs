using System.Security.Cryptography;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;

namespace CredVaultServer.Tests;

/// <summary>
/// The decisions a settings save makes about its destinations, before anything is sealed, probed or
/// written — pure, so every branch is a fact rather than a request.
/// </summary>
/// <remarks>
/// The endpoint tests drive the same decisions over the wire with a stubbed transport; this file is
/// where each branch is named on its own. The two agreeing is what makes a regression in one of them
/// visible as a sentence about a decision rather than as a 400 about a bucket.
/// </remarks>
public class BackupTargetPlanTests
{
    private static readonly TargetSecrets Secrets = new("AKIDEXAMPLE", "secret", string.Empty, string.Empty);

    private static readonly BackupTargets Sealer = new(
        RandomNumberGenerator.GetBytes(Key32.Bytes),
        new NoClients(),
        TimeProvider.System,
        NullLogger<BackupTargets>.Instance);

    private static readonly SealedTarget Nightly =
        Sealer.Seal(TargetKinds.S3, "https://s3.example.com", "eu-central-1", "vaults", "nightly", Secrets);

    [Fact]
    public void TheDeltaNamesAddedChangedAndRemovedAndNeverAKeyOrAnEndpoint()
    {
        var weekly = Sealer.Seal(TargetKinds.S3, "https://s3.example.com", "eu-central-1", "vaults", "weekly", Secrets);
        var plan = BackupTargetPlan.Of(
            [
                Request("nightly", region: "eu-west-1"),
                Request("daily", accessKeyId: "AKIDEXAMPLE", secret: "secret"),
            ],
            [Nightly, weekly]);

        plan.Removed.Should().ContainSingle().Which.Should().Be(weekly);
        plan.Delta.Should().Be("destinations ~s3 vaults/nightly +s3 vaults/daily -s3 vaults/weekly");
        plan.Delta.Should().NotContain("AKIDEXAMPLE").And.NotContain("secret").And.NotContain("s3.example.com");
    }

    [Fact]
    public void ARequestTheValidatorRefusesIsRefusedWithItsNameInFront()
    {
        // The validator's own sentence, prefixed with which destination — a settings document can carry
        // several, and "a bucket name is required" alone does not say which one.
        var plan = BackupTargetPlan.Of([Request("nightly") with { Endpoint = "http://s3.example.com" }], [Nightly]);

        plan.Problem.Should().StartWith("s3 vaults/nightly: ").And.Contain("must be https");
    }

    private static BackupTargetRequest Request(
        string prefix, string region = "eu-central-1", string? accessKeyId = null, string? secret = null) =>
        new(TargetKinds.S3, "https://s3.example.com", region, "vaults", prefix, accessKeyId, secret, null, null);

    /// <summary>Nothing here builds a client; the plan never reaches the network.</summary>
    private sealed class NoClients : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => throw new InvalidOperationException("a plan sends nothing");
    }
}
