using System.Collections.Concurrent;
using CredsBroker;
using CredsForDevs.ServiceDefaults;
using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsMcp.Tests.Support;
using FluentAssertions;

namespace CredsCli.Tests;

/// <summary>
/// A request over the limit ends with a sentence, by alias and by token, and is never sent (#486). A window of 1.32.0 and older
/// cuts the connection on such a body: by alias <c>creds</c> then died with an unhandled exception, and by token it said that the
/// action may have run.
/// </summary>
public sealed class TooLongRequestTests : IDisposable
{
    private readonly string _root = HostProcess.TempDirectory("cli-too-long");

    public void Dispose() => HostProcess.Remove(_root);

    [Fact]
    public async Task A_command_over_the_limit_is_refused_with_a_sentence_and_is_never_sent()
    {
        var ct = TestContext.Current.CancellationToken;
        var sent = new ConcurrentQueue<string>();
        await using var broker = new StubBroker((line, _) =>
        {
            if (line == "GET /v1/health")
            {
                return (200, StubBroker.HealthBody);
            }
            sent.Enqueue(line);
            return null;
        });
        var endpoints = Path.Combine(_root, "endpoints");
        broker.Announce(endpoints);
        var env = new Dictionary<string, string>
        {
            ["HOME"] = _root,
            [CredsLogging.DirectoryVariable] = _root,
            [Endpoints.DirectoryOverrideVariable] = endpoints,
        };

        foreach (var who in new[] { "prod", $"{broker.Port}.abcdefgh" })
        {
            // 12 000 letters: over 64 KiB as they are sent, and still a command line Windows takes.
            using var host = HostProcess.Start("creds", ["ssh", who, "--", new string('é', 12_000)], env);
            using var reaper = HostProcess.KillOnDispose(host);
            var stderr = host.StandardError.ReadToEndAsync(ct);
            (await HostProcess.ExitsWithinAsync(host, TimeSpan.FromSeconds(30), ct)).Should().BeTrue(who);

            var said = await stderr.WaitAsync(TimeSpan.FromSeconds(10), ct);
            said.Trim().Should().Be($"[creds-for-devs] {BrokerContract.TooLong(65_536)}", who);
            host.ExitCode.Should().Be(BrokerContract.Current.Exit("brokerFailure"), who);
        }

        sent.Should().BeEmpty("a window is never sent more than it reads");
    }
}
