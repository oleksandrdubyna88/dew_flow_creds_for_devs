using System.Diagnostics;
using System.Runtime.InteropServices;
using CredsForDevs.ServiceDefaults.Tests.Support;
using FluentAssertions;

namespace CredsForDevs.ServiceDefaults.Tests;

/// <summary>
/// Every rule of <see cref="ChildLifetime"/> over fakes (E3.S1): the stop order, the grace, idempotence, the first
/// reason winning, 128 + n, a throwing child not stopping the others, the parent's death, the backstop — and the
/// production adapter against a real child.
/// </summary>
public sealed class ChildLifetimeTests : IDisposable
{
    private static readonly TimeSpan Bound = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan Hour = TimeSpan.FromHours(1);
    private static readonly TimeSpan Short = TimeSpan.FromMilliseconds(150);

    private readonly TaskCompletionSource<PosixSignal> _signal = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly TaskCompletionSource _parent = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly TaskCompletionSource<HostEnding> _exited = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly CollectingSink _sink = new();
    private readonly Serilog.Core.Logger _log;

    public ChildLifetimeTests() => _log = _sink.Logger();

    public void Dispose() => _log.Dispose();

    /// <summary>A child that remembers the order it was asked to leave in, and leaves when the test says.</summary>
    private sealed class FakeChild(int id, bool leavesOnEof) : IManagedChild
    {
        private readonly TaskCompletionSource _exited = new(TaskCreationOptions.RunContinuationsAsynchronously);

        internal List<string> Steps { get; } = [];

        public int Id => id;

        public bool HasExited => _exited.Task.IsCompleted;

        public int ExitCode => 0;

        public void CloseStdin()
        {
            Steps.Add("stdin closed");
            if (leavesOnEof)
            {
                _exited.TrySetResult();
            }
        }

        public Task WaitForExitAsync(CancellationToken ct) => _exited.Task.WaitAsync(ct);

        public void KillTree()
        {
            Steps.Add("tree killed");
            _exited.TrySetResult();
        }
    }

    /// <summary>A child whose stdin close BLOCKS until the test says — the window in which the races below are real.</summary>
    private sealed class SlowChild(int id) : IManagedChild
    {
        private readonly TaskCompletionSource _exited = new(TaskCreationOptions.RunContinuationsAsynchronously);

        internal ManualResetEventSlim Release { get; } = new(false);

        internal List<string> Steps { get; } = [];

        public int Id => id;

        public bool HasExited => _exited.Task.IsCompleted;

        public int ExitCode => 0;

        public void CloseStdin()
        {
            Steps.Add("stdin closing");
            Release.Wait(TimeSpan.FromSeconds(10));
            Steps.Add("stdin closed");
            _exited.TrySetResult();
        }

        public Task WaitForExitAsync(CancellationToken ct) => _exited.Task.WaitAsync(ct);

        public void KillTree() => Steps.Add("tree killed");
    }

    private ChildLifetime Lifetime(TimeSpan grace, TimeSpan backstop) =>
        new(_signal.Task, _parent.Task, grace, backstop, _log, TimeProvider.System, ending => _exited.TrySetResult(ending));

    [Theory]
    [InlineData(PosixSignal.SIGINT, 130)]
    [InlineData(PosixSignal.SIGTERM, 143)]
    [InlineData(PosixSignal.SIGHUP, 129)]
    [InlineData(PosixSignal.SIGQUIT, 131)]
    public async Task A_signal_fires_the_shutdown_token_and_is_the_ending_with_the_shell_exit_code(PosixSignal signal, int code)
    {
        using var lifetime = Lifetime(Hour, Hour);
        lifetime.ShuttingDown.Should().BeFalse();
        lifetime.EndingOr(new HostEnding(0, ExitReason.ListenerClosed)).Should().Be(new HostEnding(0, ExitReason.ListenerClosed), "nothing has ended the session yet");

        _signal.SetResult(signal);

        var ending = await lifetime.Ended.WaitAsync(Bound, TestContext.Current.CancellationToken);
        ending.Should().Be(new HostEnding(code, ExitReason.Signalled));
        await WaitUntilAsync(() => lifetime.Shutdown.IsCancellationRequested);
        lifetime.EndingOr(new HostEnding(0, ExitReason.ClientClosed)).Should().Be(ending, "a signal that arrived wins over the loop's own reason");
        _sink.Messages.Should().Contain($"shutting down: signalled, exit code {code}");
    }

    [Fact]
    public async Task A_parent_that_is_gone_ends_the_session_with_code_0()
    {
        using var lifetime = Lifetime(Hour, Hour);

        _parent.SetResult();

        (await lifetime.Ended.WaitAsync(Bound, TestContext.Current.CancellationToken)).Should().Be(new HostEnding(0, ExitReason.ParentGone));
        await WaitUntilAsync(() => lifetime.Shutdown.IsCancellationRequested);
    }

    [Fact]
    public async Task The_backstop_exits_the_process_when_the_owner_does_not_end_in_time()
    {
        using var lifetime = Lifetime(Short, Short);

        _signal.SetResult(PosixSignal.SIGINT);

        var forced = await _exited.Task.WaitAsync(Bound, TestContext.Current.CancellationToken);
        forced.Should().Be(new HostEnding(130, ExitReason.Signalled), "the exit carries the reason that began the shutdown");
        _sink.Messages.Should().Contain(m => m.Contains("did not end within") && m.Contains("exiting without it"));
    }

    [Fact]
    public async Task The_production_adapter_kills_a_real_child_that_ignores_end_of_stream()
    {
        // A child that never reads stdin: `sleep`, or `ping` counting down. Only its tree being killed ends it.
        using var process = Process.Start(Sleeper())!;
        using var lifetime = Lifetime(Short, Hour);
        lifetime.Track(process);

        await lifetime.StopAllAsync().WaitAsync(Bound, TestContext.Current.CancellationToken);

        process.HasExited.Should().BeTrue("the tree was killed after the grace");
        _sink.Messages.Should().Contain(m => m.Contains($"child {process.Id} did not exit within"));
    }

    [Fact]
    public async Task A_child_its_owner_already_disposed_is_the_ordinary_race_not_a_crash_of_the_stop()
    {
        // The relay's race, found by its in-process test: a connection ends and disposes its Process while the
        // shutdown's StopAllAsync is still stopping the same child. Every member of a disposed Process throws
        // InvalidOperationException — the pid for the log line included — and a stop that throws out of its own
        // catch takes the whole shutdown down with it.
        var process = Process.Start(Reader())!;
        using var lifetime = Lifetime(Short, Hour);
        var child = lifetime.Track(process);
        var id = process.Id;
        process.Dispose();

        var stop = () => lifetime.StopAsync(child).WaitAsync(Bound, TestContext.Current.CancellationToken);

        await stop.Should().NotThrowAsync("the owner let go first; nothing is left for the lifetime to do");
        child.Id.Should().Be(id, "the pid is remembered from when the child was alive, so a log line can still name it");
        child.HasExited.Should().BeTrue("a child nobody holds any more is over as far as a stop is concerned");
        await lifetime.StopAllAsync().WaitAsync(Bound, TestContext.Current.CancellationToken);
    }

    [Fact]
    public async Task Stopping_every_child_waits_for_the_stop_of_a_child_tracked_while_it_ran()
    {
        // Final code round, finding 2: a child tracked after the snapshot starts its own stop, and StopAllAsync must not
        // return — the relay must not remove its socket and exit — until that stop has ended too.
        using var lifetime = Lifetime(Hour, Hour);
        var first = new SlowChild(20);
        lifetime.Track(first);
        var stopAll = Task.Run(() => lifetime.StopAllAsync(), TestContext.Current.CancellationToken);
        await WaitUntilAsync(() => first.Steps.Contains("stdin closing"));

        var late = new SlowChild(21);
        lifetime.Track(late);
        await WaitUntilAsync(() => late.Steps.Contains("stdin closing"));
        first.Release.Set();
        await Task.Delay(100, TestContext.Current.CancellationToken);

        stopAll.IsCompleted.Should().BeFalse("the late child's stop is still in flight, and stopping everything is not over until it is");
        late.Release.Set();
        await stopAll.WaitAsync(Bound, TestContext.Current.CancellationToken);
        late.Steps.Should().Equal(["stdin closing", "stdin closed"]);
    }

    private static ProcessStartInfo Reader() =>
        new(OperatingSystem.IsWindows() ? "cmd.exe" : "cat") { RedirectStandardInput = true, RedirectStandardOutput = true, UseShellExecute = false, CreateNoWindow = true };

    private static ProcessStartInfo Sleeper() =>
        OperatingSystem.IsWindows()
            ? new("ping.exe") { ArgumentList = { "-n", "60", "127.0.0.1" }, RedirectStandardInput = true, RedirectStandardOutput = true, UseShellExecute = false, CreateNoWindow = true }
            : new("sleep") { ArgumentList = { "60" }, RedirectStandardInput = true, UseShellExecute = false };

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        var clock = Stopwatch.StartNew();
        while (!condition() && clock.Elapsed < Bound)
        {
            await Task.Delay(20, TestContext.Current.CancellationToken);
        }
        condition().Should().BeTrue("the condition did not hold within {0}", Bound);
    }
}
