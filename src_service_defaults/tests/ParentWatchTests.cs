using System.Diagnostics;
using CredsForDevs.ServiceDefaults.Tests.Support;
using FluentAssertions;

namespace CredsForDevs.ServiceDefaults.Tests;

/// <summary>
/// Every branch of <see cref="ParentWatch"/>: the Windows handle with its pid-reuse check, the Linux/macOS
/// <c>getppid()</c> poll, and the cases where there is nothing to watch.
/// </summary>
public sealed class ParentWatchTests
{
    private static readonly TimeSpan Bound = TimeSpan.FromSeconds(10);
    private static readonly DateTime Self = new(2026, 10, 10, 12, 0, 0, DateTimeKind.Local);

    private readonly CollectingSink _sink = new();

    private sealed class FakeParent(DateTime start) : IWatchedParent
    {
        internal readonly TaskCompletionSource Exited = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public DateTime StartTime => start;

        public Task WaitForExitAsync(CancellationToken ct) => Exited.Task.WaitAsync(ct);

        public void Dispose()
        {
            // Nothing held.
        }
    }

    [Fact]
    public async Task A_parent_that_exits_is_reported_once_it_exits_and_not_before()
    {
        var parent = new FakeParent(Self.AddMinutes(-1));
        using var log = _sink.Logger();
        using var watch = ParentWatch.ForWindows(4242, Self, _ => parent, log);

        watch.Watching.Should().BeTrue();
        await Task.Delay(50, TestContext.Current.CancellationToken);
        watch.Gone.IsCompleted.Should().BeFalse("the parent is alive");

        parent.Exited.SetResult();
        await watch.Gone.WaitAsync(Bound, TestContext.Current.CancellationToken);
    }

    [Fact]
    public async Task On_unix_a_changed_ppid_means_the_process_was_re_parented()
    {
        var ppid = 700;
        using var log = _sink.Logger();
        using var watch = ParentWatch.ForUnix(700, () => ppid, TimeSpan.FromMilliseconds(20), TimeProvider.System, log);

        await Task.Delay(100, TestContext.Current.CancellationToken);
        watch.Gone.IsCompleted.Should().BeFalse("the ppid has not changed");

        ppid = 1;
        await watch.Gone.WaitAsync(Bound, TestContext.Current.CancellationToken);
        _sink.Messages.Should().Contain(m => m.Contains("re-parented"));
    }

    [Fact]
    public async Task The_real_watch_on_this_test_process_sees_a_living_parent()
    {
        // The platform path end to end: this runner's parent is alive for the whole test. A runner that IS the
        // entrypoint (ppid 0 or 1 — a container) has nothing to watch, which another test covers.
        Assert.SkipWhen(ParentProcess.Id() <= 1, "this runner was started by init; there is no parent to watch");
        using var log = _sink.Logger();
        using var watch = ParentWatch.Start(log);

        watch.Watching.Should().BeTrue("the runner has a real parent that this account may watch");
        await Task.Delay(100, TestContext.Current.CancellationToken);
        watch.Gone.IsCompleted.Should().BeFalse();
    }

    [Fact]
    public async Task The_real_windows_opener_sees_a_process_exit()
    {
        Assert.SkipUnless(OperatingSystem.IsWindows(), "the handle path is Windows'");
        // A child of this test stands in for a parent: same opener, same handle, same wait.
        using var child = Process.Start(new ProcessStartInfo("cmd.exe", "/c exit 0") { CreateNoWindow = true, UseShellExecute = false })!;
        using var log = _sink.Logger();
        using var watch = ParentWatch.ForWindows(child.Id, DateTime.MaxValue, ParentWatchOpener(), log);

        await watch.Gone.WaitAsync(Bound, TestContext.Current.CancellationToken);
    }

    /// <summary>The production opener, reached through <see cref="ParentWatch.Start"/>'s Windows branch.</summary>
    private static Func<int, IWatchedParent> ParentWatchOpener() => ParentWatch.OpenProcess;
}
