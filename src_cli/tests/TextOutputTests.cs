using System.Text;
using System.Text.Json;

using CredsBroker;

using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsMcp.Tests.Support;

using FluentAssertions;

namespace CredsCli.Tests;

/// <summary>What the BUILT binary puts on a redirected stdout, byte for byte (#530).</summary>
/// <remarks>
/// Only the Windows leg of <c>ci · clients</c> can see the code-page defect: there a process writes in its console's code page
/// unless told otherwise, and on Linux and macOS it writes UTF-8 anyway. A byte-order mark or a translated line ending
/// would fail this on every system.
/// </remarks>
public sealed class TextOutputTests : IDisposable
{
    /// <summary>
    /// A config with what a code page loses: Cyrillic, an accented letter and, held by no OEM page at all, an emoji; both
    /// line endings and a final newline, none of which may be translated.
    /// </summary>
    private const string Document = "{\r\n  \"user\": \"Привіт é\",\n  \"password\": \"ключ-🔑\"\r\n}\n";

    private readonly string _root = HostProcess.TempDirectory("text-output");

    public void Dispose() => HostProcess.Remove(_root);

    [Fact]
    public async Task A_config_reaches_a_redirected_stdout_as_the_UTF_8_bytes_of_the_vault_s_text()
    {
        var ct = TestContext.Current.CancellationToken;
        var read = "POST " + BrokerContract.Current.ConfigReadRoutePath();
        var reply = $$"""{"format":"json","body":"{{JsonEncodedText.Encode(Document)}}"}""";
        await using var window = new StubBroker((request, _) => (200, request == read ? reply : StubBroker.HealthBody));
        var endpoints = Path.Combine(_root, "endpoints");
        window.Announce(endpoints);

        using var creds = HostProcess.Start("creds", ["config", "-"], new Dictionary<string, string>
        {
            [Endpoints.DirectoryOverrideVariable] = endpoints,
            ["CREDS_LOG_DIR"] = _root,
        });
        using var reaper = HostProcess.KillOnDispose(creds);
        await creds.StandardInput.WriteLineAsync("cfgk_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE");
        creds.StandardInput.Close();

        using var stdout = new MemoryStream();
        await creds.StandardOutput.BaseStream.CopyToAsync(stdout, ct).WaitAsync(TimeSpan.FromSeconds(30), ct);
        await creds.WaitForExitAsync(ct).WaitAsync(TimeSpan.FromSeconds(30), ct);

        creds.ExitCode.Should().Be(0);
        stdout.ToArray().Should().Equal(Encoding.UTF8.GetBytes(Document), "a character lost here reaches the application as a different password");
    }
}
