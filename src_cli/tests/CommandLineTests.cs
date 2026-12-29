using CredsBroker;
using CredsCli;
using FluentAssertions;

namespace CredsCli.Tests;

/// <summary>
/// Argument parsing, and the token format — the two places where this implementation could
/// disagree with the Node one without anything failing loudly.
/// </summary>
public class CommandLineTests
{
    [Fact]
    public void Several_words_after_the_separator_are_rejoined_with_single_spaces()
    {
        var parsed = (Request.Use)CommandLine.Parse(["ssh", "1.aa", "--", "uname", "-a"]);

        parsed.Payload.Should().Be("uname -a");
    }

    [Theory]
    [InlineData("4242.abcdef", 4242, "abcdef")]
    [InlineData("1.a", 1, "a")]
    [InlineData("65535.A-b_c", 65535, "A-b_c")]
    public void A_well_formed_token_parses(string raw, int port, string secret)
    {
        var token = GrantToken.Parse(raw);

        token.Should().NotBeNull();
        token!.Port.Should().Be(port);
        token.Secret.Should().Be(secret);
    }
}
