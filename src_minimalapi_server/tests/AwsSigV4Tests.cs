using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// AWS Signature Version 4, against AWS's own published vectors.
/// </summary>
/// <remarks>
/// <para>The vectors are what make hand-rolling a signature defensible rather than reckless. They come
/// from the <c>aws-sig-v4-test-suite</c> and from the SigV4 documentation's worked example, and each
/// one is asserted at THREE points — the canonical request, the string to sign, and the signature —
/// because a single end-to-end assertion tells you the signature is wrong and not which of the four
/// stages got it wrong.</para>
///
/// <para>The credentials below are AWS's own example values, published in their documentation for
/// exactly this purpose. They open nothing.</para>
/// </remarks>
public class AwsSigV4Tests
{
    private const string AccessKey = "AKIDEXAMPLE";

    private const string Secret = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";

    private const string Region = "us-east-1";

    private static readonly DateTimeOffset At =
        new(2015, 8, 30, 12, 36, 0, TimeSpan.Zero);

    [Fact]
    public void GetVanilla()
    {
        // aws-sig-v4-test-suite/get-vanilla: the simplest request there is, and the one that catches a
        // wrong header canonicalisation, a wrong empty-query line, or a missing trailing newline.
        var signed = AwsSigV4.Sign(
            new SigV4Request(
                "GET",
                "/",
                string.Empty,
                [("Host", "example.amazonaws.com"), ("X-Amz-Date", "20150830T123600Z")],
                AwsSigV4.EmptyPayloadHash),
            AccessKey,
            Secret,
            Region,
            "service",
            At);

        signed.CanonicalRequest.Should().Be(
            "GET\n/\n\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\n"
            + "host;x-amz-date\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        signed.StringToSign.Should().Be(
            "AWS4-HMAC-SHA256\n20150830T123600Z\n20150830/us-east-1/service/aws4_request\n"
            + "bb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63");
        signed.Signature.Should().Be(
            "5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
            "the value AWS publishes in get-vanilla's own .authz file");
    }
}
