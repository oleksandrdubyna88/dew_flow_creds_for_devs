using CredsBroker;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// The caller record's two journeys inside this binary: across the WSL bridge as an argument, and
/// from the client's handshake into the label.
/// </summary>
/// <remarks>
/// <para><b>The rule, stated for both halves:</b> the side that spoke to the environment names the
/// session; the side that spoke to the client names the client. Under the relay those are two
/// processes in two kernels, and each must fill only its own half.</para>
/// <para><b>The probe cannot break the server.</b> An old <c>creds-mcp.exe</c> handed <c>--caller</c>
/// exits with a usage error before the handshake — a dead bridge, not a degraded one — so the Linux
/// half asks the binary for its <c>--help</c> once and passes the flag only when the text names it.
/// Every way that probe can fail is read as "unsupported", and the server starts without the flag.
/// Driven here with a fake launcher; the real one is <c>WindowsBridge.CaptureAsync</c>.</para>
/// </remarks>
public sealed class CallerForwardingTests
{
    private static readonly CallerRecord Forwarded = new(string.Empty, "98bf9f23", "coffeebar-d6", "CoffeeBar");

    private static readonly TimeSpan Quick = TimeSpan.FromMilliseconds(200);

    private static Task<string?> Help(string text) => Task.FromResult<string?>(text);

    // ---- T16: the probe --------------------------------------------------------------------

    [Fact]
    public async Task A_windows_half_whose_help_names_the_flag_is_handed_the_record_as_one_argument()
    {
        var warned = new List<string>();

        var args = await CallerForwarding.ArgumentsForAsync(Forwarded, () => Help("usage…\n  --caller <record>  who is asking\n"), Quick, warned.Add);

        args.Should().HaveCount(2);
        args[0].Should().Be(CallerForwarding.Flag);
        args[1].Should().MatchRegex("^[A-Za-z0-9_-]+$", "base64url: nothing a Windows command line can reinterpret");
        CallerIdentity.Decode(args[1]).Should().Be(Forwarded, "the record arrives whole");
        warned.Should().BeEmpty();
    }

    [Fact]
    public async Task A_windows_half_whose_help_does_not_name_the_flag_is_started_without_it_and_the_person_is_told()
    {
        var warned = new List<string>();

        var args = await CallerForwarding.ArgumentsForAsync(Forwarded, () => Help("creds-mcp — the MCP server. Tools: creds_list…"), Quick, warned.Add);

        args.Should().BeEmpty("an argument the old binary refuses would be a dead server, not a degraded one");
        warned.Should().ContainSingle().Which.Should().Contain("An agent");
    }
}
