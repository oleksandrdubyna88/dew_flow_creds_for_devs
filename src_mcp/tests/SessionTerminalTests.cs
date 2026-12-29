using System.Text.Json;
using System.Text.Json.Nodes;
using CredsBroker;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// <c>creds_open_terminal</c> with a tmux session (PLAN_open_terminal_attaches_a_session.md, S5).
/// </summary>
/// <remarks>
/// <para>What these pin: the body's key set (the entry, the session and its mode only when sent, the caller), the name
/// rule with the window's three sentences word for word, that a bad name is refused before anything is posted, and that
/// a 200 with no echo of the session is an old window's plain shell and is named as one.</para>
/// <para>The wire itself, against a real window, is <c>scripts/creds-mcp-itest.cjs</c>.</para>
/// </remarks>
public sealed class SessionTerminalTests
{
    private static readonly CallerRecord Caller = new("Claude Code 2.1.268", "98bf9f23", "coffeebar-d6", "CoffeeBar");

    private static string[] Keys(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return [.. doc.RootElement.EnumerateObject().Select(p => p.Name)];
    }

    [Fact]
    public void A_terminal_body_is_the_entry_the_session_its_mode_and_the_caller_and_nothing_else()
    {
        var body = UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", "work", SessionRule.AttachOnly);

        Keys(body).Should().Equal("entry", "session", "sessionMode", "caller");
        using var doc = JsonDocument.Parse(body);
        doc.RootElement.GetProperty("session").GetString().Should().Be("work");
        doc.RootElement.GetProperty("sessionMode").GetString().Should().Be("attach-only");
    }

    [Theory]
    [InlineData("""{"opened":true}""")]
    [InlineData("""{"opened":true,"session":"other"}""")]
    [InlineData("""{"opened":true,"session":null}""")]
    [InlineData("""{"opened":true,"session":7}""")]
    [InlineData("[]")]
    [InlineData("not json")]
    [InlineData("")]
    public void A_200_with_no_echo_of_the_session_is_an_old_windows_plain_shell(string body)
    {
        var answer = UseTools.TerminalAnswer(new BrokerReply(200, body), "work");

        using var doc = JsonDocument.Parse(answer);
        doc.RootElement.GetProperty("error").GetString().Should().Be(SessionRule.OldWindowError);
        doc.RootElement.GetProperty("hint").GetString().Should().Be(SessionRule.OldWindowHint);
        Answer.From(answer).IsError.Should().BeTrue();
    }

    // ---- the strict `start` request (PLAN_open_terminal_attaches_a_session.md section 16) ----------------------------------------------------

    private const string Id = "123e4567-e89b-12d3-a456-426614174000";

    private static JsonNode? Start(string json) => JsonNode.Parse(json);

    [Fact]
    public void The_body_carries_start_with_the_id_in_lower_case_and_no_field_that_was_not_sent()
    {
        var sent = new JsonObject { ["program"] = "claude", ["resume"] = Id.ToUpperInvariant(), ["folder"] = "/srv/x" };
        var body = UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", "work", null, sent);

        Keys(body).Should().Equal("entry", "session", "start", "caller");
        using var doc = JsonDocument.Parse(body);
        var start = doc.RootElement.GetProperty("start");
        start.EnumerateObject().Select(p => p.Name).Should().Equal("program", "resume", "folder");
        start.GetProperty("resume").GetString().Should().Be(Id);

        using var only = JsonDocument.Parse(UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", "work", null, Start("""{"program":"claude"}""")));
        only.RootElement.GetProperty("start").EnumerateObject().Select(p => p.Name).Should().Equal("program");
    }

    [Theory]
    [InlineData("""{"opened":true,"session":"work"}""")]
    [InlineData("""{"opened":true,"session":"work","start":null}""")]
    [InlineData("""{"opened":true,"session":"work","start":{"program":"claude"}}""")]
    [InlineData("""{"opened":true,"session":"work","start":{"program":"claude","resume":"123e4567-e89b-12d3-a456-426614174000","folder":"/srv/other"}}""")]
    [InlineData("""{"opened":true,"session":"work","start":{"program":"claude","resume":"123e4567-e89b-12d3-a456-426614174000","folder":"/srv/x","args":"x"}}""")]
    [InlineData("""{"opened":true,"session":"work","start":"claude"}""")]
    public void A_200_that_does_not_echo_the_start_is_an_older_window_and_says_claude_was_not_started(string body)
    {
        var sent = Start("""{"program":"claude","resume":"123e4567-e89b-12d3-a456-426614174000","folder":"/srv/x"}""");

        var answer = UseTools.TerminalAnswer(new BrokerReply(200, body), "work", sent);

        using var doc = JsonDocument.Parse(answer);
        doc.RootElement.GetProperty("error").GetString().Should().Be(SessionRule.OldWindowStartError);
        doc.RootElement.GetProperty("hint").GetString().Should().Be(SessionRule.OldWindowHint);
        Answer.From(answer).IsError.Should().BeTrue();
    }
}
