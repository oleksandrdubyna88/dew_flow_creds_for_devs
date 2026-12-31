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

        UseTools.StartForOlderWindow(Refused(ShapeOf129), greeted)!.Start.Select(p => p.Key).Should().Equal("program", "sessionId", "name", "resumeIfSaved");
        UseTools.StartForOlderWindow(Refused(ShapeOf129), Start($$"""{"program":"claude","sessionId":"{{Id}}"}""")).Should().BeNull("no greet was sent");
        UseTools.StartForOlderWindow(Refused(SessionRule.GrantNotAllowed), greeted).Should().BeNull("a refusal after the dialog is never asked again");
        UseTools.StartForOlderWindow(Refused(SessionRule.StartBadShape), greeted).Should().BeNull("a window that knows greet refused something else");
        UseTools.StartForOlderWindow(Refused(ShapeOf129, 500, "internal"), greeted).Should().BeNull("only the 400 of validate is before any dialog");
        UseTools.StartForOlderWindow(Refused(ShapeOf129, 400, "denied"), greeted).Should().BeNull();
        UseTools.StartForOlderWindow(new BrokerReply(200, ShapeOf129), greeted).Should().BeNull();
        UseTools.StartForOlderWindow(null, greeted).Should().BeNull();
        greeted!.AsObject().ContainsKey("greet").Should().BeTrue("the caller's start is not changed");
    }

    [Fact]
    public void A_session_opened_without_the_greeting_says_so_and_a_refusal_stays_as_it_came()
    {
        var opened = SessionRule.WithSkipped("""{"opened":true,"session":"work"}""", SessionRule.GreetSkippedKey, SessionRule.GreetSkipped);

        using var doc = JsonDocument.Parse(opened);
        doc.RootElement.GetProperty("session").GetString().Should().Be("work");
        doc.RootElement.GetProperty(SessionRule.GreetSkippedKey).GetString().Should().Be(SessionRule.GreetSkipped);
        const string refusal = """{"error":"x","hint":"y"}""";
        SessionRule.WithSkipped(refusal, SessionRule.GreetSkippedKey, SessionRule.GreetSkipped).Should().Be(refusal);
    }

    [Theory]
    [InlineData("greet")]
    [InlineData("stayOpen")]
    public void Tools_list_advertises_a_flag_as_a_boolean_so_a_client_can_tell_this_build_takes_it(string flag)
    {
        var tool = StartSchema.Declare("terminal", ModelContextProtocol.Server.McpServerTool.Create(
            (string id, JsonNode? start) => "",
            new ModelContextProtocol.Server.McpServerToolCreateOptions { Name = "creds_open_terminal" }));

        var declared = tool.ProtocolTool.InputSchema.GetProperty("properties").GetProperty("start").GetProperty("properties").GetProperty(flag);

        declared.GetProperty("type").GetString().Should().Be("boolean");
        SessionRule.StartBadShape.Should().Be("start must be an object with the fields program, resume, folder, name, sessionId, resumeIfSaved, greet and stayOpen only.");
    }

    // ---- stayOpen: a known conversation is continued and never replaced (#568) ------------------------------------------------------------

    [Fact]
    public void Stay_open_is_a_flag_only_needs_resume_and_is_sent_only_when_true()
    {
        foreach (var wrong in new[] { "\"true\"", "\"; id\"", "1", "null", "[true]" })
        {
            SessionRule.Refusal("work", null, Start($$"""{"program":"claude","resume":"{{Id}}","stayOpen":{{wrong}}}""")).Should().Be("start.stayOpen must be true or false.", wrong);
        }

        const string needsResume = "start.stayOpen needs start.resume.";
        SessionRule.Refusal("work", null, Start("""{"program":"claude","stayOpen":true}""")).Should().Be(needsResume);
        SessionRule.Refusal("work", null, Start($$"""{"program":"claude","sessionId":"{{Id}}","resumeIfSaved":true,"stayOpen":true}""")).Should().Be(needsResume);
        SessionRule.Refusal("work", null, Start($$"""{"program":"claude","resume":"{{Id}}","sessionId":"{{Id}}","stayOpen":true}""")).Should().Be(SessionRule.StartBothIds);

        var kept = Start($$"""{"program":"claude","resume":"{{Id}}","stayOpen":true}""");
        SessionRule.Refusal("work", null, kept).Should().BeNull();
        SessionRule.Normalised(kept)!.Select(p => p.Key).Should().Equal("program", "resume", "stayOpen");
        var off = Start($$"""{"program":"claude","sessionId":"{{Id}}","stayOpen":false}""");
        SessionRule.Refusal("work", null, off).Should().BeNull("false asks for nothing, also without resume");
        SessionRule.Normalised(off)!.Select(p => p.Key).Should().Equal("program", "sessionId");
    }

    [Theory]
    [InlineData("start must be an object with the fields program, resume and folder only.")]
    [InlineData(ShapeOf129)]
    [InlineData("start must be an object with the fields program, resume, folder, name, sessionId, resumeIfSaved and greet only.")]
    public void An_older_window_is_asked_again_without_stay_open_and_that_call_can_only_resume(string shape)
    {
        var kept = Start($$"""{"program":"claude","resume":"{{Id}}","name":"n","stayOpen":true}""");

        var again = UseTools.StartForOlderWindow(Refused(shape), kept)!;

        again.Start.Select(p => p.Key).Should().Equal("program", "resume", "name");
        using var doc = JsonDocument.Parse(again.Say("""{"opened":true,"session":"work"}"""));
        doc.RootElement.GetProperty("stayOpenSkipped").GetString().Should().Be(SessionRule.StayOpenSkipped);
        UseTools.StartForOlderWindow(Refused(shape, 500, "internal"), kept).Should().BeNull("only the 400 of validate is before any dialog");
        UseTools.StartForOlderWindow(Refused(SessionRule.GrantNotAllowed), kept).Should().BeNull();
        UseTools.StartForOlderWindow(Refused(SessionRule.StartBadShape), kept).Should().BeNull("a window that knows stayOpen refused something else");
        UseTools.StartForOlderWindow(Refused(shape), Start($$"""{"program":"claude","resume":"{{Id}}"}""")).Should().BeNull("no stayOpen was sent");
    }
}
