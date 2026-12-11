using System.Globalization;
using CredsBroker;

namespace CredsMcp;

/// <summary>
/// Handing the window that asked across the WSL bridge — as an argument, and only to a Windows half that knows what to do
/// with one (PLAN_open_terminal_attaches_a_session.md S6). The twin of <see cref="CallerForwarding"/>.
/// </summary>
/// <remarks>
/// <para><b>What the number is.</b> The extension puts <c>CREDS_WINDOW=&lt;its pid&gt;</c> into the environment of its own window's
/// terminals, and the pid is the number in that window's announcement file name (<see cref="Endpoints"/>). An agent started in one
/// of those terminals has it in its environment. It is a hint about which window to ask FIRST for a call that opens a session
/// terminal, and nothing more: the announcement file is not secret, and a wrong, dead or missing value only leaves today's order.</para>
/// <para><b>Why an argument, and why a probe.</b> The reasons are the caller record's, written in <see cref="CallerForwarding"/>:
/// an environment variable does not cross from WSL into a Windows child, and an old <c>creds-mcp.exe</c> handed a flag it does not
/// know exits with a usage error before the handshake. The Linux half reads the help text for the flag and passes it only when the
/// text names it; every failure of that read means "unsupported", and the Windows half is started without the flag.</para>
/// </remarks>
internal static class WindowForwarding
{
    /// <summary>The argument, and the word the probe looks for in the help text.</summary>
    internal const string Flag = "--window";

    /// <summary>The variable the extension sets in its window's terminals.</summary>
    internal const string Variable = Endpoints.WindowVariable;

    /// <summary>The number in the environment, or null when there is none or the text is not one (<see cref="Endpoints.WindowFrom"/>).</summary>
    internal static int? FromEnvironment(Func<string, string?> get) => Endpoints.WindowFrom(get(Variable));

    /// <summary>
    /// The argument list for the number: <c>--window &lt;pid&gt;</c> when the probe says the Windows half knows the flag, nothing
    /// otherwise — and nothing, without probing, when there is no number to forward.
    /// </summary>
    /// <param name="window">What the Linux half learnt from its environment.</param>
    /// <param name="probeHelp">Runs the Windows binary's <c>--help</c> hermetically and answers its stdout, or <c>null</c>.</param>
    /// <param name="timeout">How long the probe may take before it is abandoned.</param>
    /// <param name="warn">Where to say that the Windows half is too old to be told which window asked.</param>
    internal static async Task<IReadOnlyList<string>> ArgumentsForAsync(
        int? window,
        Func<Task<string?>> probeHelp,
        TimeSpan timeout,
        Action<string> warn)
    {
        if (window is not { } pid)
        {
            return [];
        }

        var help = await CallerForwarding.ProbeAsync(probeHelp, timeout).ConfigureAwait(false);
        if (help is not null && help.Contains(Flag, StringComparison.Ordinal))
        {
            return [Flag, pid.ToString(CultureInfo.InvariantCulture)];
        }

        warn($"the Windows creds-mcp.exe predates {Flag}, so a terminal with a tmux session may open in another window than the one that asked — reinstall it with \"CredsForDevs: Install the MCP Server…\" to fix that.");
        return [];
    }
}
