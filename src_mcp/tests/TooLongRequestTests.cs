using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using CredsBroker;
using CredsForDevs.ServiceDefaults;
using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsMcp.Tests.Support;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// A request over the limit is answered with a sentence and a hint, and never sent (#486). A window of 1.32.0 and older cuts
/// the connection on such a body, and the tool call then ended as "An error occurred invoking 'creds_exec'".
/// </summary>
public sealed class TooLongRequestTests : IDisposable
{
    private readonly string _root = HostProcess.TempDirectory("mcp-too-long");

    public void Dispose() => HostProcess.Remove(_root);

    [Fact]
    public async Task A_request_over_the_limit_is_answered_with_a_sentence_and_a_hint_and_is_never_sent()
    {
        var ct = TestContext.Current.CancellationToken;
        var sent = new ConcurrentQueue<string>();
        // The old window: healthy, and every other request is cut without an answer.
        await using var broker = new StubBroker((line, _) =>
        {
            if (line == "GET /v1/health")
            {
                return (200, StubBroker.HealthBody);
            }
            sent.Enqueue(line);
            return null;
        });
        var endpoints = Path.Combine(_root, "endpoints");
        broker.Announce(endpoints);
        var env = new Dictionary<string, string>
        {
            ["HOME"] = _root,
            [CredsLogging.DirectoryVariable] = _root,
            [Endpoints.DirectoryOverrideVariable] = endpoints,
        };
        using var host = HostProcess.Start("creds-mcp", [], env);
        using var reaper = HostProcess.KillOnDispose(host);
        await McpScript.SpeakAsync(host, McpScript.ClaudeCodeHandshake(), McpScript.ClaudeCodeReplyIds, ct);

        // 12 000 letters, over 64 KiB as they are sent: the limit counts encoded bytes, not characters.
        var secret = new string('é', 12_000);
        (string Tool, JsonObject Arguments, int Limit)[] calls =
        [
            ("creds_exec", new() { ["entry"] = "e1", ["command"] = secret }, 65_536),
            ("creds_create", new() { ["name"] = "n", ["kind"] = "ssh", ["secret"] = secret }, 65_536),
            ("creds_kind_help", new() { ["kind"] = new string('x', 20_000) }, 8_192),
        ];
        foreach (var (tool, arguments, limit) in calls)
        {
            await host.StandardInput.WriteLineAsync(McpScript.ToolCall(tool, tool, arguments).AsMemory(), ct);
            await host.StandardInput.FlushAsync(ct);
            var reply = await ReplyAsync(host.StandardOutput, tool, ct);

            var text = reply["result"]!["content"]![0]!["text"]!.GetValue<string>();
            var answer = JsonNode.Parse(text)!.AsObject();
            answer["error"]!.GetValue<string>().Should().Be(BrokerContract.TooLong(limit), tool);
            answer["hint"]!.GetValue<string>().Should().NotBeEmpty(tool);
            text.Should().NotContain("éé", "no part of the request comes back");
        }

        sent.Should().BeEmpty("a window is never sent more than it reads");
    }

    private static async Task<JsonNode> ReplyAsync(StreamReader output, string id, CancellationToken ct)
    {
        while (true)
        {
            var line = await output.ReadLineAsync(ct).AsTask().WaitAsync(TimeSpan.FromSeconds(30), ct)
                ?? throw new InvalidOperationException($"stdout ended before {id} was answered");
            if (McpScript.IdOf(line) == id)
            {
                return JsonNode.Parse(line)!;
            }
        }
    }
}
