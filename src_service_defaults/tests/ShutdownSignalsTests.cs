using System.Runtime.InteropServices;
using FluentAssertions;

namespace CredsForDevs.ServiceDefaults.Tests;

/// <summary>The handled termination signals: which, the first one wins, and the exit code each one means.</summary>
public sealed class ShutdownSignalsTests
{
    [Fact]
    public void The_four_termination_signals_are_handled()
    {
        ShutdownSignals.Handled.Should().BeEquivalentTo(
            [PosixSignal.SIGINT, PosixSignal.SIGTERM, PosixSignal.SIGHUP, PosixSignal.SIGQUIT]);
    }

    [Fact]
    public async Task A_real_signal_is_handled_and_reported_instead_of_ending_the_process()
    {
        // Linux and macOS only: a real SIGHUP sent to this test process. Registered with Cancel = true, it must
        // be reported and must NOT take the default disposition — which would end the test run itself.
        Assert.SkipWhen(OperatingSystem.IsWindows(), "Windows maps these onto console events, not signals a process can send itself");
        using var signals = ShutdownSignals.Register();

        Kill(Environment.ProcessId, ShutdownSignals.Number(PosixSignal.SIGHUP)).Should().Be(0);

        (await signals.Received.WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken)).Should().Be(PosixSignal.SIGHUP);
    }

    [System.Runtime.InteropServices.DllImport("libc", EntryPoint = "kill", SetLastError = true)]
    private static extern int Kill(int pid, int signal);
}
