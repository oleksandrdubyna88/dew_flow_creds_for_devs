using CredsBroker;
using CredsForDevs.ServiceDefaults;
using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// <c>creds-mcp --version</c> (plan §5.2.5): which build this is, and inside WSL which build the Windows half
/// is — the line the extension's stale-install check reads (§5.8).
/// </summary>
public sealed class VersionTests : IDisposable
{
    private readonly string _root = HostProcess.TempDirectory("mcp-version");

    public void Dispose() => HostProcess.Remove(_root);

    /// <summary>What <c>--version</c> writes, as lines, for this bridge.</summary>
    private static async Task<string[]> VersionLinesAsync(bool insideWsl, WindowsBridge half)
    {
        using var output = new StringWriter();
        await Program.WriteVersionAsync(output, insideWsl, Program.AskWindowsHalf(half), half.WindowsBinary());
        return output.ToString().Split(output.NewLine, StringSplitOptions.RemoveEmptyEntries);
    }

    [Fact]
    public async Task Inside_wsl_the_second_line_is_the_windows_halfs_own_answer_and_its_path()
    {
        // The built binary stands in for the Windows half: the same probe, a real process, a real answer.
        var half = new WindowsBridge(HostProcess.Binary("creds-mcp"), "CREDS_TEST_UNSET_" + Guid.NewGuid().ToString("N"));

        var lines = await VersionLinesAsync(insideWsl: true, half);

        lines.Should().Equal(
            $"creds-mcp {Program.Version}",
            $"windows half: creds-mcp {Program.Version} ({HostProcess.Binary("creds-mcp")})");
    }

    [Fact]
    public async Task The_built_binary_prints_its_version_and_writes_no_log_file()
    {
        var ct = TestContext.Current.CancellationToken;
        using var host = HostProcess.Start("creds-mcp", ["--version"], new Dictionary<string, string> { [CredsLogging.DirectoryVariable] = _root });
        using var reaper = HostProcess.KillOnDispose(host);

        var stdout = await host.StandardOutput.ReadToEndAsync(ct);
        await host.WaitForExitAsync(ct).WaitAsync(TimeSpan.FromSeconds(30), ct);

        host.ExitCode.Should().Be(0);
        stdout.Trim().Should().Be($"creds-mcp {Program.Version}");
        Directory.GetFiles(_root, "*.log", SearchOption.AllDirectories).Should().BeEmpty("a one-shot answer writes no file (plan §5.1)");
    }
}
