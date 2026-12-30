using CredsForDevs.ServiceDefaults.Tests.Support;
using FluentAssertions;

namespace CredsCli.Tests;

/// <summary><c>creds --version</c>, through the BUILT binary (#513).</summary>
public sealed class VersionTests : IDisposable
{
    private readonly string _root = HostProcess.TempDirectory("version");

    public void Dispose() => HostProcess.Remove(_root);

    [Fact]
    public async Task Inside_WSL_it_answers_for_itself_and_an_unstamped_build_names_no_release()
    {
        var ct = TestContext.Current.CancellationToken;
        // The stand-in Windows half echoes stdin: a relayed call would print nothing and exit 0.
        var env = new Dictionary<string, string>
        {
            ["WSL_DISTRO_NAME"] = "no-wsl",
            ["CREDS_WINDOWS_BINARY"] = FakeChild.Echo(_root),
        };
        using var creds = HostProcess.Start("creds", ["--version"], env);
        using var reaper = HostProcess.KillOnDispose(creds);
        creds.StandardInput.Close();

        var stdout = await creds.StandardOutput.ReadToEndAsync(ct).WaitAsync(TimeSpan.FromSeconds(30), ct);
        await creds.WaitForExitAsync(ct).WaitAsync(TimeSpan.FromSeconds(30), ct);

        creds.ExitCode.Should().Be(0);
        stdout.TrimEnd().Should().Be("creds 0.0.0 (not a release build)");
    }
}
