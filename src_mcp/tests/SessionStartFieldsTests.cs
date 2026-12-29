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

    // ---- greet: a fixed first message for a NEW conversation; no caller text ------------------------------------------------------------

    [Theory]
    [InlineData("\"Hello\"")]
    [InlineData("\"Hello; id\"")]
    [InlineData("\"$(id)\"")]
    [InlineData("\"true\"")]
    [InlineData("1")]
    [InlineData("null")]
    [InlineData("[\"Hello\"]")]
    public void Greet_is_a_flag_only_so_no_text_of_the_caller_can_reach_the_command(string greet)
    {
        var start = Start($$"""{"program":"claude","sessionId":"{{Id}}","greet":{{greet}}}""");

        SessionRule.Refusal("work", null, start).Should().Be(SessionRule.StartBadGreet);
    }

    [Fact]
    public void Greet_needs_a_new_conversations_id_and_is_sent_only_when_true()
    {
        SessionRule.Refusal("work", null, Start("""{"program":"claude","greet":true}""")).Should().Be(SessionRule.StartGreetNeedsId);
        SessionRule.Refusal("work", null, Start($$"""{"program":"claude","resume":"{{Id}}","greet":true}""")).Should().Be(SessionRule.StartGreetNeedsId);
        var greeted = Start($$"""{"program":"claude","sessionId":"{{Id}}","name":"n","resumeIfSaved":true,"greet":true}""");
        SessionRule.Refusal("work", null, greeted).Should().BeNull();
        SessionRule.Normalised(greeted)!.Select(p => p.Key).Should().Equal("program", "name", "sessionId", "resumeIfSaved", "greet");
        SessionRule.Normalised(Start($$"""{"program":"claude","sessionId":"{{Id}}","greet":false}"""))!.Select(p => p.Key).Should().Equal("program", "sessionId");
    }

    private static BrokerReply Refused(string message, int status = 400, string code = "invalid_request") =>
        new(status, new JsonObject { ["error"] = new JsonObject { ["code"] = code, ["message"] = message } }.ToJsonString());

    private const string ShapeOf129 = "start must be an object with the fields program, resume, folder, name, sessionId and resumeIfSaved only.";

    [Fact]
    public void Only_a_1_29_windows_shape_refusal_of_greet_is_posted_again_and_then_without_greet()
    {
        var greeted = Start($$"""{"program":"claude","sessionId":"{{Id}}","name":"n","resumeIfSaved":true,"greet":true}""");

        UseTools.StartWithoutGreet(Refused(ShapeOf129), greeted)!.Select(p => p.Key).Should().Equal("program", "sessionId", "name", "resumeIfSaved");
        UseTools.StartWithoutGreet(Refused(ShapeOf129), Start($$"""{"program":"claude","sessionId":"{{Id}}"}""")).Should().BeNull("no greet was sent");
        UseTools.StartWithoutGreet(Refused(SessionRule.GrantNotAllowed), greeted).Should().BeNull("a refusal after the dialog is never asked again");
        UseTools.StartWithoutGreet(Refused(SessionRule.StartBadShape), greeted).Should().BeNull("a window that knows greet refused something else");
        UseTools.StartWithoutGreet(Refused(ShapeOf129, 500, "internal"), greeted).Should().BeNull("only the 400 of validate is before any dialog");
        UseTools.StartWithoutGreet(Refused(ShapeOf129, 400, "denied"), greeted).Should().BeNull();
        UseTools.StartWithoutGreet(new BrokerReply(200, ShapeOf129), greeted).Should().BeNull();
        UseTools.StartWithoutGreet(null, greeted).Should().BeNull();
        greeted!.AsObject().ContainsKey("greet").Should().BeTrue("the caller's start is not changed");
    }

    [Fact]
    public void A_session_opened_without_the_greeting_says_so_and_a_refusal_stays_as_it_came()
    {
        var opened = SessionRule.WithGreetSkipped("""{"opened":true,"session":"work"}""");

        using var doc = JsonDocument.Parse(opened);
        doc.RootElement.GetProperty("session").GetString().Should().Be("work");
        doc.RootElement.GetProperty(SessionRule.GreetSkippedKey).GetString().Should().Be(SessionRule.GreetSkipped);
        const string refusal = """{"error":"x","hint":"y"}""";
        SessionRule.WithGreetSkipped(refusal).Should().Be(refusal);
    }

    [Fact]
    public void Tools_list_advertises_greet_as_a_boolean_so_a_client_can_tell_this_build_takes_it()
    {
        var tool = StartSchema.Declare("terminal", ModelContextProtocol.Server.McpServerTool.Create(
            (string id, JsonNode? start) => "",
            new ModelContextProtocol.Server.McpServerToolCreateOptions { Name = "creds_open_terminal" }));

        var greet = tool.ProtocolTool.InputSchema.GetProperty("properties").GetProperty("start").GetProperty("properties").GetProperty("greet");

        greet.GetProperty("type").GetString().Should().Be("boolean");
        SessionRule.StartBadShape.Should().Be("start must be an object with the fields program, resume, folder, name, sessionId, resumeIfSaved and greet only.");
    }
}
