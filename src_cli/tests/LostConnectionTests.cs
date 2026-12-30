using CredsBroker;
using CredsForDevs.ServiceDefaults;
using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsMcp.Tests.Support;
using FluentAssertions;

namespace CredsCli.Tests;

/// <summary>
/// A window that closes or reloads while <c>creds</c> waits for it cuts the connection. By alias that ended as an unhandled
/// exception; the person is told that the action may have run, the same as with a token.
/// </summary>
public sealed class LostConnectionTests : IDisposable
{
    private readonly string _root = HostProcess.TempDirectory("cli-lost");

    public void Dispose() => HostProcess.Remove(_root);

    [Theory]
    [InlineData("the action may or may not have run", "ssh", "prod", "--", "uptime")]
    [InlineData("no CredsForDevs window is running here", "ls")]
    public async Task A_window_that_closes_during_the_call_ends_with_a_sentence(string said, params string[] arguments)
    {
        var ct = TestContext.Current.CancellationToken;
        // Healthy, and every other request is cut without an answer.
        await using var broker = new StubBroker((line, _) => line == "GET /v1/health" ? (200, StubBroker.HealthBody) : null);
        var endpoints = Path.Combine(_root, "endpoints");
        broker.Announce(endpoints);
        var env = new Dictionary<string, string>
        {
            ["HOME"] = _root,
            [CredsLogging.DirectoryVariable] = _root,
            [Endpoints.DirectoryOverrideVariable] = endpoints,
        };

        using var host = HostProcess.Start("creds", arguments, env);
        using var reaper = HostProcess.KillOnDispose(host);
        var stderr = host.StandardError.ReadToEndAsync(ct);
        (await HostProcess.ExitsWithinAsync(host, TimeSpan.FromSeconds(30), ct)).Should().BeTrue();

        var text = (await stderr.WaitAsync(TimeSpan.FromSeconds(10), ct)).Trim();
        text.Should().StartWith("[creds-for-devs] ").And.Contain(said).And.NotContain("   at ");
        host.ExitCode.Should().Be(BrokerContract.Current.Exit(arguments[0] == "ls" ? "brokerUnreachable" : "brokerFailure"));
    }
}
