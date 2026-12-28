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

    /// <summary>The sentence the window of 1.28.0 refuses an unknown field of <c>start</c> with, as it shipped.</summary>
    private const string ShippedShape = "start must be an object with the fields program, resume and folder only.";

    private static readonly CallerRecord Caller = new("Claude Code 2.1.268", "98bf9f23", "coffeebar-d6", "CoffeeBar");

    private static JsonNode? Start(string json) => JsonNode.Parse(json);

    private static BrokerReply Refusal(string message) =>
        new(400, new JsonObject { ["error"] = new JsonObject { ["code"] = "invalid_request", ["message"] = message } }.ToJsonString());

    private static string ErrorOf(string answer)
    {
        using var doc = JsonDocument.Parse(answer);
        return doc.RootElement.GetProperty("error").GetString()!;
    }

    [Fact]
    public void The_sentences_are_the_windows_own_word_for_word()
    {
        SessionRule.StartBadShape.Should().Be("start must be an object with the fields program, resume, folder, name, sessionId and resumeIfSaved only.");
        SessionRule.StartBadName.Should().Be("start.name must be 1 to 64 characters: letters, digits, \"_\" and \"-\", and it must not start with \"-\".");
        SessionRule.StartBadSessionId.Should().Be("start.sessionId must be a session id: 8-4-4-4-12 hexadecimal digits.");
        SessionRule.StartBadResumeIfSaved.Should().Be("start.resumeIfSaved must be true or false.");
        SessionRule.StartResumeIfSavedNeedsId.Should().Be("start.resumeIfSaved needs start.sessionId.");
        SessionRule.StartBothIds.Should().Be("start takes resume or sessionId, not both.");
    }

    [Theory]
    [InlineData("""{"program":"claude","name":"work-1"}""")]
    [InlineData("""{"program":"claude","sessionId":"123E4567-E89B-12D3-A456-426614174000","name":"n"}""")]
    [InlineData("""{"program":"claude","sessionId":"123e4567-e89b-12d3-a456-426614174000","resumeIfSaved":true}""")]
    [InlineData("""{"program":"claude","sessionId":"123e4567-e89b-12d3-a456-426614174000","resumeIfSaved":false}""")]
    [InlineData("""{"program":"claude","resume":"123e4567-e89b-12d3-a456-426614174000","name":"n"}""")]
    public void A_good_start_with_the_new_fields_is_sent(string start)
    {
        SessionRule.Refusal("work", null, Start(start)).Should().BeNull();
    }

    [Theory]
    [InlineData("""{"program":"claude","name":"a b"}""", SessionRule.StartBadName)]
    [InlineData("""{"program":"claude","name":"-x"}""", SessionRule.StartBadName)]
    [InlineData("""{"program":"claude","name":"a'b"}""", SessionRule.StartBadName)]
    [InlineData("""{"program":"claude","name":null}""", SessionRule.StartBadName)]
    [InlineData("""{"program":"claude","name":7}""", SessionRule.StartBadName)]
    [InlineData("""{"program":"claude","sessionId":"x"}""", SessionRule.StartBadSessionId)]
    [InlineData("""{"program":"claude","sessionId":null}""", SessionRule.StartBadSessionId)]
    [InlineData("""{"program":"claude","sessionId":"123e4567-e89b-12d3-a456-426614174000","resumeIfSaved":"true"}""", SessionRule.StartBadResumeIfSaved)]
    [InlineData("""{"program":"claude","sessionId":"123e4567-e89b-12d3-a456-426614174000","resumeIfSaved":1}""", SessionRule.StartBadResumeIfSaved)]
    [InlineData("""{"program":"claude","sessionId":"123e4567-e89b-12d3-a456-426614174000","resumeIfSaved":null}""", SessionRule.StartBadResumeIfSaved)]
    [InlineData("""{"program":"claude","resumeIfSaved":true}""", SessionRule.StartResumeIfSavedNeedsId)]
    [InlineData("""{"program":"claude","resume":"123e4567-e89b-12d3-a456-426614174000","sessionId":"123e4567-e89b-12d3-a456-426614174000"}""", SessionRule.StartBothIds)]
    [InlineData("""{"program":"claude","folder":"x","name":"-"}""", SessionRule.StartBadFolder)]
    [InlineData("""{"program":"claude","name":"-","sessionId":"x"}""", SessionRule.StartBadName)]
    public void A_bad_new_field_is_refused_with_its_sentence(string start, string sentence)
    {
        SessionRule.Refusal("work", null, Start(start)).Should().Be(sentence);
    }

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

    [Theory]
    [InlineData("""{"program":"claude","sessionId":"123e4567-e89b-12d3-a456-426614174000","resumeIfSaved":true}""", true)]
    [InlineData("""{"program":"claude","sessionId":"123e4567-e89b-12d3-a456-426614174000"}""", false)]
    [InlineData("""{"program":"claude","sessionId":"123e4567-e89b-12d3-a456-426614174000","resumeIfSaved":"true"}""", false)]
    public void The_echo_of_a_start_with_a_flag_must_carry_the_flag(string echoed, bool accepted)
    {
        var sent = Start($$"""{"program":"claude","sessionId":"{{Id}}","resumeIfSaved":true}""");
        var body = $$"""{"opened":true,"session":"work","start":{{echoed}}}""";

        var answer = UseTools.TerminalAnswer(new BrokerReply(200, body), "work", sent);

        (answer == body).Should().Be(accepted, answer);
    }

    [Theory]
    [InlineData("""{"program":"claude","name":"n"}""")]
    [InlineData("""{"program":"claude","sessionId":"123e4567-e89b-12d3-a456-426614174000"}""")]
    public void The_shipped_windows_shape_refusal_of_a_new_field_is_named_as_an_older_window(string start)
    {
        var answer = UseTools.TerminalAnswer(Refusal(ShippedShape), "work", Start(start));

        ErrorOf(answer).Should().Be(SessionRule.OldWindowFieldsError);
        answer.Should().Contain(SessionRule.OldWindowFieldsHint);
    }

    [Fact]
    public void The_same_refusal_of_a_start_with_no_new_field_is_passed_on_in_the_windows_words()
    {
        ErrorOf(UseTools.TerminalAnswer(Refusal(ShippedShape), "work", Start("""{"program":"claude"}"""))).Should().Be(ShippedShape);
    }

    [Fact]
    public void The_schema_of_the_tool_declares_the_fields_of_start()
    {
        var source = new CallerSource(new CallerRecord(string.Empty, string.Empty, string.Empty, string.Empty));
        var tool = Program.ToolsFor(BrokerContract.Current, source).Single(t => t.ProtocolTool.Name == "creds_open_terminal");

        var start = tool.ProtocolTool.InputSchema.GetProperty("properties").GetProperty("start");

        start.GetProperty("properties").EnumerateObject().Select(p => p.Name)
            .Should().Equal("program", "resume", "folder", "name", "sessionId", "resumeIfSaved");
        start.GetProperty("properties").EnumerateObject().Select(p => p.Name)
            .Should().Equal(SessionRule.Keys, "the schema offers exactly what the rule takes");
        start.GetProperty("properties").GetProperty("name").GetProperty("pattern").GetString().Should().Contain($"{{0,{SessionRule.NameMax - 1}}}");
        start.GetProperty("properties").GetProperty("folder").GetProperty("pattern").GetString().Should().Contain($"{{0,{SessionRule.FolderMax - 1}}}");
        start.GetProperty("required").EnumerateArray().Select(e => e.GetString()).Should().Equal("program");
        start.GetProperty("additionalProperties").GetBoolean().Should().BeFalse();
        start.GetProperty("properties").GetProperty("program").GetProperty("enum").EnumerateArray().Select(e => e.GetString()).Should().Equal("claude");
        start.GetProperty("properties").GetProperty("resumeIfSaved").GetProperty("type").GetString().Should().Be("boolean");
        start.GetProperty("default").ValueKind.Should().Be(JsonValueKind.Null, "start stays optional");
    }
}
