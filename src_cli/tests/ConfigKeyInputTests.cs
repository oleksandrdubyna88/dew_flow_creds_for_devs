using System.Text;
using CredsCli;
using FluentAssertions;

namespace CredsCli.Tests;

/// <summary>
/// Where <c>creds config</c> finds its key: one line of stdin for <c>-</c>, <c>CREDSFORDEVS_KEY</c>
/// with no argument — and never the other source as a quiet fallback.
/// </summary>
public class ConfigKeyInputTests
{
    /// <summary>Key-shaped, and fake: no window ever minted it.</summary>
    private const string FakeKey = "cfgk_FAKEFAKEFAKEFAKEFAKEFAKEFAKE";

    private static Func<Stream> Stdin(string text) => () => new MemoryStream(Encoding.UTF8.GetBytes(text));

    private static Func<string, string?> Env(string? value) =>
        name => name == ConfigKeyInput.Variable ? value : null;

    private static Func<Stream> NeverOpened() => () => throw new InvalidOperationException("stdin was opened for the environment form");

    [Fact]
    public void A_found_key_never_prints_itself()
    {
        // A positional record's generated ToString prints every member. One interpolated log line
        // or one failed assertion that formats the object would then write the key out.
        var found = new ConfigKey.Found(FakeKey);

        found.ToString().Should().NotContain(FakeKey).And.NotContain("FAKE");
        $"{found}".Should().NotContain("FAKE");
        found.Value.Should().Be(FakeKey, "the value itself is still there for the one call that sends it");
    }

    [Fact]
    public void The_variable_is_the_one_the_extension_names()
    {
        // configKey.ts:44 — the panel, the mint dialog and every snippet say this name.
        ConfigKeyInput.Variable.Should().Be("CREDSFORDEVS_KEY");
    }

    [Theory]
    [InlineData(FakeKey + "\n")]
    [InlineData(FakeKey + "\r\n")]
    [InlineData(FakeKey)]
    [InlineData("  " + FakeKey + "  \n")]
    public void One_line_of_stdin_is_the_key(string text)
    {
        var key = ConfigKeyInput.Resolve(ConfigKeySource.Stdin, Env(null), Stdin(text));

        key.Should().BeOfType<ConfigKey.Found>().Which.Value.Should().Be(FakeKey);
    }

    [Fact]
    public void No_argument_reads_the_variable_and_never_touches_stdin()
    {
        var key = ConfigKeyInput.Resolve(ConfigKeySource.Environment, Env(FakeKey), NeverOpened());

        key.Should().BeOfType<ConfigKey.Found>().Which.Value.Should().Be(FakeKey);
    }
}
