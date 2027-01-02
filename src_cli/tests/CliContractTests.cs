using System.Text.Json;
using CredsBroker;
using CredsCli;
using FluentAssertions;

namespace CredsCli.Tests;

/// <summary>
/// What this binary, specifically, promises the shared contract — and the alias grammar that
/// decides whether an argument is a name or a token.
/// </summary>
/// <remarks>
/// <para>Split out of the broker library's own tests when the client became a library shared
/// with <c>creds-mcp</c> (2026-08-27). The library's tests assert what the CONTRACT says; these
/// assert that <b>this</b> binary's verbs and exit codes are all in it, which is a claim about
/// <c>creds</c> and would be false for a second binary with a different verb list.</para>
/// <para>The alias grammar is here for the same reason: it exists so that
/// <c>creds ssh &lt;token&gt;</c> and <c>creds ssh &lt;alias&gt;</c> can share one argument
/// position. That is a fact about this command line, not about the protocol.</para>
/// </remarks>
public sealed class CliContractTests
{
    [Fact]
    public void Every_verb_this_binary_offers_has_a_route_in_the_contract()
    {
        var contract = BrokerContract.Current;

        foreach (var spoken in new[] { "ssh", "terminal", "run", "script", "db", "env", "vpn-up", "vpn-down" })
        {
            var wire = CommandLine.WireVerb(spoken);
            contract.RouteFor(wire).Should().NotBeNull($"`creds {spoken}` posts to the {wire} route");
        }
    }

    [Theory]
    [InlineData("ssh", "exec")]
    [InlineData("terminal", "terminal")]
    [InlineData("run", "run")]
    [InlineData("script", "run")]
    [InlineData("db", "query")]
    [InlineData("env", "exportEnv")]
    [InlineData("vpn-up", "up")]
    [InlineData("vpn-down", "down")]
    public void Each_spoken_verb_has_the_alias_route_of_the_action_the_window_knows(string spoken, string action) =>
        BrokerContract.Current.AliasRoute(CommandLine.WireVerb(spoken)).Should().Be("/v1/alias/" + action);

    [Fact]
    public void Every_exit_code_this_binary_names_exists_in_the_contract()
    {
        // `Exit` falls back to brokerFailure for an unknown name, which is right at runtime and
        // wrong to rely on: a typo would silently report every refusal as 95.
        var contract = BrokerContract.Current;
        var used = new[]
        {
            "usage", "brokerUnreachable", "unknownToken", "denied", "entityGone",
            "busy", "brokerFailure", "consentTimeout", "remoteTimeout", "toolMissing", "refused",
        };

        foreach (var name in used)
        {
            contract.ExitCodes.Should().ContainKey(name);
        }
    }

    // ---- T11: every body this binary posts carries the caller, and still only its named fields ----

    private static readonly CallerRecord Caller = new("creds CLI", "98bf9f23", "coffeebar-d6", "CoffeeBar");

    private static string[] Keys(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return [.. doc.RootElement.EnumerateObject().Select(p => p.Name)];
    }

    [Fact]
    public void An_alias_body_carries_the_alias_its_payload_and_the_caller_and_nothing_else()
    {
        Keys(Program.AliasBody("prod", "exec", "uname -a", Caller)).Should().Equal("alias", "command", "caller");
        Keys(Program.AliasBody("prod", "db", "select 1", Caller)).Should().Equal("alias", "query", "caller");
        Keys(Program.AliasBody("prod", "terminal", null, Caller)).Should().Equal("alias", "caller");
    }

    [Fact]
    public void A_token_body_carries_the_payload_and_the_caller_and_nothing_else()
    {
        Keys(Program.RequestBody("exec", "uname -a", Caller)).Should().Equal("command", "caller");
        Keys(Program.RequestBody("db", "select 1", Caller)).Should().Equal("query", "caller");
        Keys(Program.RequestBody("terminal", null, Caller)).Should().Equal("caller");
    }

    [Fact]
    public void The_caller_object_is_the_contract_s_four_fields_in_the_contract_s_order()
    {
        using var doc = JsonDocument.Parse(Program.AliasBody("prod", "exec", "uptime", Caller));

        var caller = doc.RootElement.GetProperty(BrokerContract.Current.CallerField());
        caller.EnumerateObject().Select(p => p.Name).Should().Equal(BrokerContract.Current.Caller!.Fields);
        caller.GetProperty("agent").GetString().Should().Be("creds CLI");
        caller.GetProperty("cwd").GetString().Should().Be("CoffeeBar");
    }
}
