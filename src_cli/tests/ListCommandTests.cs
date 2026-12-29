using System.Text.Json;
using CredsBroker;
using CredsCli;
using FluentAssertions;

namespace CredsCli.Tests;

/// <summary>
/// `creds ls` — the verb that names no entry.
/// </summary>
/// <remarks>
/// It is the only verb that takes neither a token nor an alias, which makes it the one place the
/// argument parser could plausibly demand something that does not exist. The rest is about what
/// the wire shape may carry: names and kinds, and by design nothing that addresses an entry.
/// </remarks>
public class ListCommandTests
{
    [Fact]
    public void The_listing_shape_carries_names_and_kinds_and_nothing_else()
    {
        // The safety argument for an unauthenticated listing rests entirely on this. An
        // accountId or entityId here would hand a local process the addresses it would otherwise
        // have to be given.
        var json = """{"aliases":[{"name":"prod","kind":"ssh"},{"name":"staging-db","kind":"db"}]}""";

        var parsed = JsonSerializer.Deserialize(json, CredsJsonContext.Default.AliasListResponse);

        parsed!.Aliases.Should().HaveCount(2);
        parsed.Aliases![0].Name.Should().Be("prod");
        parsed.Aliases[0].Kind.Should().Be("ssh");

        var round = JsonSerializer.Serialize(parsed, CredsJsonContext.Default.AliasListResponse);
        foreach (var forbidden in new[] { "accountId", "entityId", "secret", "token", "host" })
        {
            round.Should().NotContain(forbidden);
        }
    }
}
