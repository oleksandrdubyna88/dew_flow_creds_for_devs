using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using CredsBroker;
using CredsForDevs.ServiceDefaults;
using CredsMcp;
using CredsMcp.Tests.Support;
using CredsForDevs.ServiceDefaults.Tests.Support;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// <c>keepFocus</c> of <c>creds_open_terminal</c> (#556): what is posted, and how a caller learns that an older window did not know the field.
/// </summary>
public sealed class KeepFocusTests
{
    private const string Id = "123e4567-e89b-12d3-a456-426614174000";
    private static readonly CallerRecord Caller = new("Claude Code 2.1.268", "98bf9f23", "coffeebar-d6", "CoffeeBar");

    private static JsonObject Json(string text) => JsonNode.Parse(text)!.AsObject();

    [Fact]
    public void The_body_carries_the_field_only_when_it_is_true()
    {
        Json(UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", null, null, keepFocus: true)).Select(p => p.Key).Should().Equal("entry", "keepFocus", "caller");
        Json(UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", null, null)).Select(p => p.Key).Should().Equal("entry", "caller");
    }

    [Fact]
    public void Only_a_successful_answer_without_the_echo_says_the_focus_was_taken()
    {
        const string old = """{"opened":true}""";
        const string known = """{"opened":true,"keepFocus":true}""";
        const string refusal = """{"error":"x","hint":"y"}""";

        Json(KeepFocus.Said(old, asked: true))["keepFocusSkipped"]!.GetValue<string>().Should().Be(KeepFocus.Skipped);
        KeepFocus.Said(old, asked: false).Should().Be(old);
        KeepFocus.Said(known, asked: true).Should().Be(known);
        KeepFocus.Said(refusal, asked: true).Should().Be(refusal);
    }

    [Fact]
    public async Task A_1_29_0_window_is_asked_twice_with_the_field_and_the_answer_says_both_that_were_skipped()
    {
        var ct = TestContext.Current.CancellationToken;
        const string shapeOf129 = "start must be an object with the fields program, resume, folder, name, sessionId and resumeIfSaved only.";
        var posted = new ConcurrentQueue<JsonObject>();
        await using var window = new StubBroker((request, body) =>
        {
            if (request.StartsWith("GET ", StringComparison.Ordinal))
            {
                return (200, StubBroker.HealthBody);
            }

            posted.Enqueue(Json(body));
            return Json(body)["start"]!["greet"] is null
                ? (200, $$$"""{"opened":true,"session":"work","start":{"program":"claude","sessionId":"{{{Id}}}"}}""")
                : (400, new JsonObject { ["error"] = new JsonObject { ["code"] = "invalid_request", ["message"] = shapeOf129 } }.ToJsonString());
        });
        var root = HostProcess.TempDirectory("mcp-keep-focus");
        try
        {
            var endpoints = Path.Combine(root, "endpoints");
            window.Announce(endpoints);
            using var host = HostProcess.Start("creds-mcp", [], new Dictionary<string, string> { [CredsLogging.DirectoryVariable] = root, [Endpoints.DirectoryOverrideVariable] = endpoints });
            using var reaper = HostProcess.KillOnDispose(host);
            await McpScript.SpeakAsync(host, McpScript.ClaudeCodeHandshake(), McpScript.ClaudeCodeReplyIds, ct);

            await host.StandardInput.WriteLineAsync(McpScript.ToolCall("call-1", "creds_open_terminal", new JsonObject
            {
                ["entry"] = "e-1",
                ["session"] = "work",
                ["start"] = Json($$"""{"program":"claude","sessionId":"{{Id}}","greet":true}"""),
                ["keepFocus"] = true,
            }).AsMemory(), ct);
            await host.StandardInput.FlushAsync(ct);
            var reply = await host.StandardOutput.ReadLineAsync(ct).AsTask().WaitAsync(TimeSpan.FromSeconds(30), ct);

            // The answer stands in the message: without it a window that was never asked leaves no trace of why (#595).
            posted.Select(body => (bool?)body["keepFocus"]).Should().Equal([true, true], "the answer was {0}", reply);
            var answer = Json(Json(reply!)["result"]!["content"]![0]!["text"]!.GetValue<string>());
            answer.Select(p => p.Key).Should().Equal("opened", "session", "start", "greetSkipped", "keepFocusSkipped");
        }
        finally
        {
            HostProcess.Remove(root);
        }
    }
}
