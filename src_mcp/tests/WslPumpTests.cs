using System.Text;

using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// The endings of a carried session, which are not symmetrical.
/// </summary>
/// <remarks>
/// <para>What these can cover is the rule the pump applies when one side stops: a client hanging
/// up must not cost the child's last reply, and a child that has gone must not leave this process
/// waiting on a client that may never close its end. Both are decisions made here, on streams,
/// and both were wrong at some point in the design. Since E3 there are two more: a client that hung up
/// is not waited for past a bound (defect B's second half), and a shutdown returns the pump at once.</para>
/// <para>What they deliberately do NOT claim is that a Windows process on the other side of a
/// kernel boundary actually answers — that is a fact about another machine's process table, and
/// asserting it from here would be the mistake <c>AgentRelayTests</c> names in its own comment.
/// It is covered by <c>scripts/creds-mcp-wsl-itest.cjs</c>, which drives the real binary inside a
/// real distribution against a real window — and, for the child's fate, by <c>WslPumpHostTests</c>.</para>
/// </remarks>
public sealed class WslPumpTests
{
    private const string Request = """{"jsonrpc":"2.0","id":1,"method":"initialize"}""";
    private const string Reply = """{"jsonrpc":"2.0","id":1,"result":{}}""";

    [Fact]
    public async Task A_client_that_hangs_up_still_receives_what_the_child_was_saying()
    {
        // The ending that is easy to get wrong: stdin reaching end-of-stream is the client saying
        // "no more requests", not "discard the answer to the last one". Ending the pump there
        // truncates the stream at the exact moment an orderly shutdown was happening.
        var fromClient = new MemoryStream(Encoding.UTF8.GetBytes(Request));
        var toChild = new ClosingStream();
        var fromChild = new HeldStream(Reply);
        var toClient = new MemoryStream();

        var pump = WslPump.PumpAsync(fromClient, toChild, fromChild, toClient);
        pump.IsCompleted.Should().BeFalse("the child had not finished answering");

        fromChild.HangUp();
        await pump.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);

        Encoding.UTF8.GetString(toClient.ToArray()).Should().Be(Reply);
        toChild.Written.Should().Be(Request);
        toChild.Closed.Should().BeTrue("the child must learn the client hung up, or it waits forever");
    }

    [Fact]
    public async Task A_child_that_has_gone_ends_the_pump_without_waiting_for_the_client()
    {
        // The other ending, and the one that hangs a process if it is written symmetrically: an
        // MCP client keeps its end of stdin open for as long as it believes the server is alive,
        // so waiting for it to close would mean waiting for a decision it is waiting on US for.
        var fromClient = new HeldStream(Request);
        var toChild = new ClosingStream();
        var fromChild = new MemoryStream(Encoding.UTF8.GetBytes(Reply));
        var toClient = new MemoryStream();

        await WslPump
            .PumpAsync(fromClient, toChild, fromChild, toClient)
            .WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);

        Encoding.UTF8.GetString(toClient.ToArray()).Should().Be(Reply);
    }

    [Fact]
    public async Task A_shutdown_during_the_wait_for_the_last_reply_is_still_an_interruption()
    {
        var fromClient = new MemoryStream(Encoding.UTF8.GetBytes(Request));
        var toChild = new ClosingStream();
        var fromChild = new HeldStream(string.Empty);
        var toClient = new MemoryStream();
        using var shutdown = new CancellationTokenSource();

        var pump = WslPump.PumpAsync(fromClient, toChild, fromChild, toClient, TimeSpan.FromHours(1), Serilog.Core.Logger.None, shutdown.Token);
        await Task.Delay(50, TestContext.Current.CancellationToken);
        await shutdown.CancelAsync();

        (await pump.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken)).Should().Be(WslPump.Ending.Interrupted);
    }
}
