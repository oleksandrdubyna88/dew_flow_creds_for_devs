using System.Diagnostics;
using System.Text.Json.Nodes;
using CredsBroker;
using CredsForDevs.ServiceDefaults;
using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsMcp;
using CredsMcp.Tests.Support;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// A session that ends lets go of the broker call it was waiting on (E2.S3, plan §5.3).
/// </summary>
/// <remarks>
/// <para>Before E2 no <see cref="CancellationToken"/> crossed from a tool to the broker: every call made its own
/// ten-minute source. Cancelling the server's run token then cancelled the SDK's handler but not the HTTP call
/// inside it, so the shutdown hung until the deadline killed the process — the connection to the window closed
/// only because the process died. The window (E4) learns that its requester is gone from exactly that close,
/// so it must come from the cancellation, promptly, with the process still in charge of its own exit.</para>
/// <para>The process test asserts both halves of that: the stub sees the connection close within
/// <c>drain + deadline</c>, AND the run's log has no "did not stop within" line — a forced exit would close the
/// socket in time too, and is exactly the behaviour this replaces.</para>
/// </remarks>
public sealed class ToolCancellationTests : IDisposable
{
    private static readonly TimeSpan DrainPlusDeadline = LifetimeTimings.Default.Drain + LifetimeTimings.Default.Deadline;

    private readonly string _root = HostProcess.TempDirectory("mcp-e2s3");

    public void Dispose() => HostProcess.Remove(_root);

    [Fact]
    public async Task A_tool_call_in_flight_at_end_of_stream_closes_its_broker_connection_without_a_forced_exit()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var broker = new StubBroker();
        var endpoints = Path.Combine(_root, "endpoints");
        broker.Announce(endpoints);
        var env = new Dictionary<string, string>
        {
            [CredsLogging.DirectoryVariable] = _root,
            [Endpoints.DirectoryOverrideVariable] = endpoints,
        };

        using var host = HostProcess.Start("creds-mcp", [], env);
        using var reaper = HostProcess.KillOnDispose(host);
        await McpScript.SpeakAsync(host, McpScript.ClaudeCodeHandshake(), McpScript.ClaudeCodeReplyIds, ct);
        var call = McpScript.ToolCall("call-1", "creds_exec", new JsonObject { ["entry"] = "e1", ["command"] = "true" });
        await host.StandardInput.WriteLineAsync(call.AsMemory(), ct);
        await host.StandardInput.FlushAsync(ct);
        await broker.PostArrived.WaitAsync(TimeSpan.FromSeconds(30), ct);

        var closedAt = Stopwatch.StartNew();
        host.StandardInput.Close();
        await broker.PostClosed.WaitAsync(DrainPlusDeadline + TimeSpan.FromSeconds(4), ct);
        closedAt.Elapsed.Should().BeLessThan(DrainPlusDeadline, "the cancelled call closes its connection, it does not wait for the process to die");

        (await McpScript.ExitsWithinAsync(host, TimeSpan.FromSeconds(10), ct)).Should().BeTrue();
        var log = HostProcess.Read(HostProcess.LogFileOf(_root, Program.AppName, host.Id));
        log.Should().Contain("exited: code 0, reason clientClosed", "the positive control: the file is this run's");
        log.Should().NotContain("did not stop within", "the shutdown finished because the call was cancelled, not because a deadline killed it");
    }
}
