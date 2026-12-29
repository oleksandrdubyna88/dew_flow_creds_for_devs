using System.Text.Json;
using System.Text.Json.Nodes;
using CredsBroker;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// The fields <c>name</c>, <c>sessionId</c> and <c>resumeIfSaved</c> of <c>start</c>, and what <c>tools/list</c> says of <c>start</c>
/// (PLAN_session_start_login_shell.md D3, D6).
/// </summary>
/// <remarks>The wire against a real window is <c>scripts/creds-mcp-itest.cjs</c>.</remarks>
public sealed class SessionStartFieldsTests
{
    private const string Id = "123e4567-e89b-12d3-a456-426614174000";

    private static readonly CallerRecord Caller = new("Claude Code 2.1.268", "98bf9f23", "coffeebar-d6", "CoffeeBar");

    private static JsonNode? Start(string json) => JsonNode.Parse(json);

    [Fact]
    public void The_body_carries_the_ids_in_lower_case_and_resumeIfSaved_only_when_true()
    {
        var sent = Start($$"""{"program":"claude","sessionId":"{{Id.ToUpperInvariant()}}","name":"n","resumeIfSaved":true}""");

        using var doc = JsonDocument.Parse(UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", "work", null, sent));
        var start = doc.RootElement.GetProperty("start");

        start.EnumerateObject().Select(p => p.Name).Should().Equal("program", "name", "sessionId", "resumeIfSaved");
        start.GetProperty("sessionId").GetString().Should().Be(Id);
        start.GetProperty("resumeIfSaved").GetBoolean().Should().BeTrue();
        SessionRule.Normalised(Start($$"""{"program":"claude","sessionId":"{{Id}}","resumeIfSaved":false}"""))!.Select(p => p.Key).Should().Equal("program", "sessionId");
    }
}
