using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// Azure Blob Storage's SharedKey authorisation, pinned at both of its steps.
/// </summary>
/// <remarks>
/// <para>The string to sign and the signature are asserted separately, for the reason the SigV4 suite
/// gives: one end-to-end assertion says the signature is wrong and not which of the thirteen lines got
/// it wrong. The expected values were produced by an INDEPENDENT implementation of the documented
/// algorithm rather than by this one — a vector a suite computes with the code under test pins
/// nothing.</para>
///
/// <para>The account key below is base64 of a fixed sample string. It opens nothing.</para>
/// </remarks>
public class AzureSharedKeyTests
{
    private const string Account = "myaccount";

    private const string Key = "bXlhY2NvdW50a2V5bXlhY2NvdW50a2V5bXlhY2NvdW50a2V5MDA=";

    private static readonly DateTimeOffset At =
        new(2026, 9, 7, 12, 0, 0, TimeSpan.Zero);

    [Fact]
    public void APutBlobSignsThirteenLinesAndTheCanonicalResource()
    {
        var signed = AzureSharedKey.Sign(
            "PUT",
            Account,
            Key,
            "/backups/cred-vault-20260907-030405Z.cvbk",
            [
                ("Content-Type", "application/octet-stream"),
                ("x-ms-blob-type", AzureSharedKey.BlockBlob),
                ("x-ms-date", AzureSharedKey.Stamp(At)),
                ("x-ms-version", AzureSharedKey.Version),
            ],
            [],
            1_048_576);

        signed.StringToSign.Should().Be(
            "PUT\n\n\n1048576\n\napplication/octet-stream\n\n\n\n\n\n\n"
            + "x-ms-blob-type:BlockBlob\n"
            + "x-ms-date:Mon, 07 Sep 2026 12:00:00 GMT\n"
            + "x-ms-version:2021-12-02\n"
            + "/myaccount/backups/cred-vault-20260907-030405Z.cvbk");
        signed.Signature.Should().Be("6SzNALRsNbkAVPr3eXbob3YFXgVIbvBJzEz19Fi0VhM=");
        signed.Authorization.Should().Be($"SharedKey myaccount:{signed.Signature}");
    }

    [Fact]
    public void ZeroContentLengthIsAnEMPTYLineAndNotAZero()
    {
        // Azure's one documented irregularity, and the reason it has its own test: a "0" here produces
        // a signature that is correct for every request with a body and wrong for every request
        // without one — which is every HEAD, every list and every delete this client sends.
        var signed = AzureSharedKey.Sign(
            "HEAD", Account, Key, "/backups", [("x-ms-date", AzureSharedKey.Stamp(At))], [], 0);

        signed.StringToSign.Should().StartWith("HEAD\n\n\n\n");
        signed.StringToSign.Should().NotContain("\n0\n");
    }
}
