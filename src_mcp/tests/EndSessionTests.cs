using System.Text.Json;
using System.Text.Json.Nodes;
using CredsBroker;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary><c>creds_end_session</c> (PLAN_session_start_login_shell.md D4): the body it posts and how it reads the window's reply.</summary>
public sealed class EndSessionTests
{
    private static readonly CallerRecord Caller = new("Claude Code 2.1.268", "98bf9f23", "coffeebar-d6", "CoffeeBar");

    private static readonly UseTools.UseTool Tool = UseTools.All.Single(t => t.Name == "creds_end_session");

    private static BrokerReply Refused(int status, string code, string message) =>
        new(status, new JsonObject { ["error"] = new JsonObject { ["code"] = code, ["message"] = message } }.ToJsonString());

    [Fact]
    public void The_tool_posts_the_action_endSession_with_the_entry_and_the_session()
    {
        Tool.Action.Should().Be("endSession");
        using var doc = JsonDocument.Parse(UseTools.EndSessionBody(BrokerContract.Current, Caller, "e-1", "work"));

        doc.RootElement.EnumerateObject().Select(p => p.Name).Should().Equal("entry", "session", "caller");
        doc.RootElement.GetProperty("session").GetString().Should().Be("work");
    }

    [Theory]
    [InlineData("""{"opened":true}""")]
    [InlineData("""{"session":"other","outcome":"ended"}""")]
    [InlineData("not json")]
    public void A_200_that_is_not_the_answer_of_this_session_is_an_error(string body)
    {
        var answer = UseTools.EndSessionAnswer(new BrokerReply(200, body), "work");

        using var doc = JsonDocument.Parse(answer);
        doc.RootElement.GetProperty("error").GetString().Should().Contain("may or may not have ended");
    }

    [Theory]
    [InlineData("denied", SessionRule.GrantNotAllowed)]
    [InlineData("consent_timeout", "Nobody answered.")]
    [InlineData("consent_timeout", SessionRule.GrantNotAllowed)]
    public void A_person_who_did_not_allow_it_is_the_outcome_declined(string code, string message)
    {
        var answer = UseTools.EndSessionAnswer(Refused(403, code, message), "work");

        using var doc = JsonDocument.Parse(answer);
        doc.RootElement.EnumerateObject().Select(p => p.Name).Should().Equal("session", "outcome", "exitCode", "reason");
        doc.RootElement.GetProperty("exitCode").ValueKind.Should().Be(JsonValueKind.Null, "nothing ran");
        doc.RootElement.GetProperty("outcome").GetString().Should().Be("declined");
        doc.RootElement.GetProperty("reason").GetString().Should().Be(message);
    }

    [Fact]
    public void The_sentence_of_a_refused_grant_is_the_one_the_window_says()
    {
        var source = File.ReadAllText(Path.Combine(RepositoryRoot(), "src_vs_code", "src", "brokerRequests.ts"));

        source.Should().Contain($"export const GRANT_NOT_ALLOWED = '{SessionRule.GrantNotAllowed}';");
    }

    private static string RepositoryRoot()
    {
        var folder = new DirectoryInfo(AppContext.BaseDirectory);
        while (folder is not null && !File.Exists(Path.Combine(folder.FullName, "contract", "broker-v1.json")))
        {
            folder = folder.Parent;
        }

        return folder?.FullName ?? throw new InvalidOperationException("The repository root was not found above the test binaries.");
    }
}
