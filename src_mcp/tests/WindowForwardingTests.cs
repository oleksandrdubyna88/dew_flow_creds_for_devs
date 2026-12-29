using CredsBroker;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// The window number's journey across the WSL bridge: as an argument, and only to a Windows half that knows what to
/// do with one (PLAN_open_terminal_attaches_a_session.md S6). The twin of <see cref="CallerForwardingTests"/>.
/// </summary>
/// <remarks>
/// <para>An old <c>creds-mcp.exe</c> handed <c>--window</c> exits with a usage error before the handshake: a dead bridge, not a
/// degraded one. So the Linux half asks the binary for its <c>--help</c> and passes the flag only when the text names it, and
/// every way that probe can fail is read as "unsupported". A window number that is missing, malformed or never forwarded costs
/// nothing but the preference.</para>
/// </remarks>
public sealed class WindowForwardingTests
{
    private static readonly TimeSpan Quick = TimeSpan.FromMilliseconds(200);

    private static Task<string?> Help(string text) => Task.FromResult<string?>(text);

    [Fact]
    public async Task A_windows_half_whose_help_names_the_flag_is_handed_the_number_as_one_argument()
    {
        var warned = new List<string>();

        var args = await WindowForwarding.ArgumentsForAsync(4242, () => Help("usage…\n  --window <pid>  the window that asked\n"), Quick, warned.Add);

        args.Should().Equal(WindowForwarding.Flag, "4242");
        warned.Should().BeEmpty();
    }

    [Fact]
    public async Task A_windows_half_whose_help_does_not_name_the_flag_is_started_without_it_and_the_log_says_so()
    {
        var warned = new List<string>();

        var args = await WindowForwarding.ArgumentsForAsync(4242, () => Help("creds-mcp — the MCP server. --caller <record>. Tools: creds_list…"), Quick, warned.Add);

        args.Should().BeEmpty("an argument the old binary refuses would be a dead server, not a degraded one");
        warned.Should().ContainSingle().Which.Should().Contain("predates --window");
    }
}
