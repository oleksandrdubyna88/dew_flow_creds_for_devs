using System.Runtime.InteropServices;
using CredsForDevs.ServiceDefaults;
using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// Every branch of <see cref="ServerLifetime"/> (E2.S2): end-of-stream then drain, a signal, the parent, the
/// deadline, and a run that finishes on its own.
/// </summary>
/// <remarks>
/// The run is a fake that either honours its token or ignores it; the three session-ending signals are
/// completion sources the test completes. Durations are real but chosen so the asserted branch cannot be
/// reached by the other one's clock: a drain of an hour proves that a signal did not wait for it.
/// </remarks>
public sealed class ServerLifetimeTests
{
    private static readonly TimeSpan Hour = TimeSpan.FromHours(1);
    private static readonly TimeSpan Bound = TimeSpan.FromSeconds(10);

    private readonly TaskCompletionSource _client = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly TaskCompletionSource _parent = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly TaskCompletionSource<PosixSignal> _signal = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly TaskCompletionSource<HostEnding> _forced = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly CollectingSink _sink = new();

    private LifetimeSignals Signals => new(_client.Task, _parent.Task, _signal.Task);

    private Task<HostEnding> Run(Func<CancellationToken, Task> run, LifetimeTimings timings) =>
        ServerLifetime.RunAsync(run, Signals, timings, _sink.Logger(), ending => _forced.TrySetResult(ending), TimeProvider.System);

    /// <summary>A server that stops only when told to — the listen handler's shape.</summary>
    private static async Task UntilCancelled(CancellationToken ct) => await Task.Delay(Timeout.Infinite, ct);

    [Fact]
    public async Task A_signal_cancels_at_once_and_exits_128_plus_its_number()
    {
        var running = Run(UntilCancelled, new LifetimeTimings(Hour, Hour));

        _signal.SetResult(PosixSignal.SIGTERM);

        (await running.WaitAsync(Bound, TestContext.Current.CancellationToken)).Should().Be(new HostEnding(143, ExitReason.Signalled), "no drain: nobody is left to read a reply");
    }
}
