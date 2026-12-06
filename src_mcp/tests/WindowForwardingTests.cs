using System.ComponentModel;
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

    [Fact]
    public async Task A_probe_that_answers_nothing_fails_or_hangs_starts_the_server_without_the_flag()
    {
        (await WindowForwarding.ArgumentsForAsync(4242, () => Task.FromResult<string?>(null), Quick, _ => { })).Should().BeEmpty();
        (await WindowForwarding.ArgumentsForAsync(4242, () => throw new Win32Exception("The system cannot find the file specified"), Quick, _ => { })).Should().BeEmpty();
        (await WindowForwarding.ArgumentsForAsync(4242, () => throw new InvalidOperationException("could not start creds-mcp.exe"), Quick, _ => { })).Should().BeEmpty();

        var hanging = new TaskCompletionSource<string?>();
        var started = DateTime.UtcNow;
        (await WindowForwarding.ArgumentsForAsync(4242, () => hanging.Task, Quick, _ => { })).Should().BeEmpty();
        (DateTime.UtcNow - started).Should().BeLessThan(TimeSpan.FromSeconds(5), "the probe may delay the server, never stop it");
    }

    [Fact]
    public async Task No_number_forwards_nothing_and_does_not_even_probe()
    {
        var probed = false;

        var args = await WindowForwarding.ArgumentsForAsync(
            null,
            () =>
            {
                probed = true;
                return Help("--window");
            },
            Quick,
            _ => { });

        args.Should().BeEmpty();
        probed.Should().BeFalse("there is nothing to forward, so the extra process launch is not paid for");
    }

    [Fact]
    public void The_number_is_read_from_the_variable_the_extension_sets_and_a_wrong_text_is_no_number()
    {
        WindowForwarding.FromEnvironment(name => name == "CREDS_WINDOW" ? "4242" : null).Should().Be(4242);
        WindowForwarding.FromEnvironment(_ => null).Should().BeNull();
        WindowForwarding.FromEnvironment(_ => "").Should().BeNull();
        WindowForwarding.FromEnvironment(_ => "4242; rm -rf").Should().BeNull();
        WindowForwarding.FromEnvironment(_ => "-1").Should().BeNull();
        WindowForwarding.Variable.Should().Be(Endpoints.WindowVariable);
    }

    [Fact]
    public void Only_a_session_call_carries_the_number_to_the_walk()
    {
        UseTools.WindowFor("work", 4242).Should().Be(4242);
        UseTools.WindowFor("work", null).Should().BeNull();
        UseTools.WindowFor(null, 4242).Should().BeNull("a call without session keeps today's order");
    }

    [Fact]
    public void The_help_text_names_the_flag_because_the_probe_reads_it_there()
    {
        Program.HelpText.Should().Contain(WindowForwarding.Flag).And.Contain(WindowForwarding.Variable);
    }
}
