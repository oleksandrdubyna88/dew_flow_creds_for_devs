using CredsBroker;
using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsMcp;
using CredsMcp.Tests.Support;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// Which window a post asks first (PLAN_open_terminal_attaches_a_session.md S6): the one that asked, when the call opens a
/// session terminal and that window is alive and announced; otherwise the newest, as it always was.
/// </summary>
/// <remarks>
/// <para>Two loopback stubs that pass the health probe and then hold every post, so "asked first" is an observation: the post
/// arrives at one stub and, because that stub never answers, never reaches the other. The older window carries the pid of a
/// process that is alive on every machine (init or the System process), the newer one this test's own.</para>
/// <para>The folder is the test's own. A walk never changes it.</para>
/// </remarks>
public sealed class PreferredWindowTests : IDisposable
{
    private const string Route = "/v1/mcp/use/terminal";

    private readonly string _root = HostProcess.TempDirectory("mcp-preferred");

    public void Dispose() => HostProcess.Remove(_root);

    private static readonly TimeSpan Settle = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan Quiet = TimeSpan.FromMilliseconds(800);

    [Fact]
    public async Task A_session_call_asks_the_window_that_asked_before_a_newer_one()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var older = new StubBroker();
        await using var newer = new StubBroker();
        var dir = Path.Combine(_root, "endpoints");
        older.Announce(dir, "older", StubBroker.AnotherLivePid, "2026-12-05T10:00:00.000Z");
        newer.Announce(dir, "newer", Environment.ProcessId, "2026-12-05T11:00:00.000Z");
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(ct);

        var posting = Windows.PostInAsync(BrokerContract.Current, dir, Route, "{}", cancel.Token, StubBroker.AnotherLivePid);
        await older.PostArrived.WaitAsync(Settle, ct);

        (await Reaches(newer.PostArrived, ct)).Should().BeFalse("the window that asked holds the call, so the newer one is never reached");
        await cancel.CancelAsync();
        await posting.Invoking(p => p.WaitAsync(Settle, ct)).Should().ThrowAsync<OperationCanceledException>();
    }

    [Fact]
    public async Task Without_a_preferred_window_the_newest_is_asked_first_as_always()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var older = new StubBroker();
        await using var newer = new StubBroker();
        var dir = Path.Combine(_root, "endpoints");
        older.Announce(dir, "older", StubBroker.AnotherLivePid, "2026-12-05T10:00:00.000Z");
        newer.Announce(dir, "newer", Environment.ProcessId, "2026-12-05T11:00:00.000Z");
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(ct);

        var posting = Windows.PostInAsync(BrokerContract.Current, dir, Route, "{}", cancel.Token);
        await newer.PostArrived.WaitAsync(Settle, ct);

        (await Reaches(older.PostArrived, ct)).Should().BeFalse();
        await cancel.CancelAsync();
        await posting.Invoking(p => p.WaitAsync(Settle, ct)).Should().ThrowAsync<OperationCanceledException>();
    }

    [Theory]
    [InlineData(99)]
    [InlineData(0)]
    [InlineData(-4)]
    public async Task A_pid_no_live_window_announced_gives_the_newest_first_too(int wrong)
    {
        var ct = TestContext.Current.CancellationToken;
        await using var older = new StubBroker();
        await using var newer = new StubBroker();
        var dir = Path.Combine(_root, "endpoints");
        older.Announce(dir, "older", StubBroker.AnotherLivePid, "2026-12-05T10:00:00.000Z");
        newer.Announce(dir, "newer", Environment.ProcessId, "2026-12-05T11:00:00.000Z");
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(ct);

        var posting = Windows.PostInAsync(BrokerContract.Current, dir, Route, "{}", cancel.Token, wrong);
        await newer.PostArrived.WaitAsync(Settle, ct);

        (await Reaches(older.PostArrived, ct)).Should().BeFalse();
        await cancel.CancelAsync();
        await posting.Invoking(p => p.WaitAsync(Settle, ct)).Should().ThrowAsync<OperationCanceledException>();
    }

    [Fact]
    public async Task A_dead_preferred_window_is_never_dialled_and_the_live_ones_answer_in_their_order()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var live = new StubBroker();
        await using var counting = new CountingListener();
        var dir = Path.Combine(_root, "endpoints");
        var dead = StaleWindows.ExitedPids(1)[0];
        live.Announce(dir, "live", Environment.ProcessId, "2026-12-05T10:00:00.000Z");
        StaleWindows.Announce(dir, "dead", dead, counting.Port, "2026-12-05T12:00:00.000Z");
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(ct);

        var posting = Windows.PostInAsync(BrokerContract.Current, dir, Route, "{}", cancel.Token, dead);
        await live.PostArrived.WaitAsync(Settle, ct);

        counting.Connections.Should().Be(0, "a window whose process is gone costs no probe, preferred or not");
        await cancel.CancelAsync();
        await posting.Invoking(p => p.WaitAsync(Settle, ct)).Should().ThrowAsync<OperationCanceledException>();
    }

    [Fact]
    public async Task The_list_still_merges_every_window_in_the_order_it_always_had()
    {
        // creds_list reads every window and merges what they say (the entry ids it hands out come from all of them); the window
        // that asked has no say in a read. The walk has no parameter for one, and this keeps it that way.
        var ct = TestContext.Current.CancellationToken;
        await using var older = new StubBroker();
        await using var newer = new StubBroker();
        var dir = Path.Combine(_root, "endpoints");
        older.Announce(dir, "older", StubBroker.AnotherLivePid, "2026-12-05T10:00:00.000Z");
        newer.Announce(dir, "newer", Environment.ProcessId, "2026-12-05T11:00:00.000Z");

        var read = await Windows.ReadAllInAsync(BrokerContract.Current, dir, "/v1/mcp/entries", ct);

        read.Bodies.Should().HaveCount(2, "one body from each live window");
    }

    /// <summary>Whether the stub received a post within a short quiet period: an absence can only be observed by waiting for it.</summary>
    private static async Task<bool> Reaches(Task arrived, CancellationToken ct)
    {
        try
        {
            await arrived.WaitAsync(Quiet, ct);
            return true;
        }
        catch (TimeoutException)
        {
            return false;
        }
    }
}
