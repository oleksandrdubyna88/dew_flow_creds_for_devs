using CredsBroker;
using FluentAssertions;

namespace CredsBroker.Tests;

/// <summary>
/// The WSL decision, which has to be right in both directions: relaying when we should not
/// would break every ordinary Linux install, and failing to relay inside WSL leaves the CLI
/// dialling a loopback where nothing of ours listens.
/// </summary>
public class WslInteropTests
{
    private const string WslProcVersion =
        "Linux version 5.15.167.4-microsoft-standard-WSL2 (root@build) #1 SMP";

    [Fact]
    public void Inside_wsl_the_call_is_relayed_to_the_windows_binary()
    {
        WslInterop.ShouldRelay(isWindows: false, distro: "Ubuntu-24.04", procVersion: null, alreadyRelayed: false)
            .Should().BeTrue();
    }

    [Fact]
    public void Proc_version_alone_is_enough_when_the_variable_is_missing()
    {
        // WSL_DISTRO_NAME is absent in some service and container contexts inside WSL, so the
        // kernel string is the second, independent signal.
        WslInterop.ShouldRelay(isWindows: false, distro: null, procVersion: WslProcVersion, alreadyRelayed: false)
            .Should().BeTrue();
    }

    [Fact]
    public void A_process_started_by_a_relay_never_relays_again()
    {
        // Not belt-and-braces: without this guard a layout where "creds.exe" resolves back to a
        // Linux binary forks processes until the machine gives up.
        WslInterop.ShouldRelay(isWindows: false, distro: "Ubuntu-24.04", procVersion: WslProcVersion, alreadyRelayed: true)
            .Should().BeFalse();
    }

    [Fact]
    public void A_relay_with_input_redirects_stdin_and_nothing_else()
    {
        // stdout and stderr stay inherited, exactly as Relay leaves them: the config document is
        // parsed by a program, and a pump in between is how a bridge quietly re-encodes it.
        var start = new WindowsBridge("some-binary", "CREDS_TEST_UNSET_VARIABLE").StartInfoWithInput(["config", "-"]);

        start.RedirectStandardInput.Should().BeTrue();
        start.RedirectStandardOutput.Should().BeFalse("stdout passes through byte for byte");
        start.RedirectStandardError.Should().BeFalse("a diagnostic from the Windows side reaches the terminal");
        start.ArgumentList.Should().Equal("config", "-");
        start.Environment[WslInterop.RelayedVariable].Should().Be("1");
        start.Environment[WslInterop.WslEnvVariable].Should().Contain(
            WslInterop.RelayedVariable,
            "the variable crosses the bridge only when WSLENV names it (E3: the Windows half watched the wrong parent without it)");
    }

    [Fact]
    public void A_relay_with_input_delivers_the_text_and_closes_stdin()
    {
        // A real child that reads stdin to EOF and says by its exit code whether the text arrived.
        // One left with stdin open would hang here instead of exiting.
        var (binary, args) = OperatingSystem.IsWindows()
            ? ("findstr", new[] { "/c:needle-7f3a" })
            : ("grep", new[] { "-q", "needle-7f3a" });
        var bridge = new WindowsBridge(binary, "CREDS_TEST_UNSET_VARIABLE");

        bridge.RelayWithInput(args, "needle-7f3a\n").Should().Be(0);
        bridge.RelayWithInput(args, "haystack\n").Should().NotBe(0);
    }

    [Fact]
    public void A_piped_launch_is_wrapped_in_setpriv_pdeathsig_when_setpriv_is_present()
    {
        // Defect D: the interop proxy must carry PR_SET_PDEATHSIG(SIGKILL) so the kernel ends it — even when it has
        // been SIGSTOPped — the instant this wrapper dies. `setpriv --pdeathsig KILL --` arms it, and the binary and
        // its own arguments follow the `--`.
        var (fileName, arguments) =
            WindowsBridge.WithParentDeath("/usr/bin/setpriv", "creds-mcp.exe", ["--caller", "abc"]);

        fileName.Should().Be("/usr/bin/setpriv");
        arguments.Should().Equal("--pdeathsig", "KILL", "--", "creds-mcp.exe", "--caller", "abc");
    }
}
