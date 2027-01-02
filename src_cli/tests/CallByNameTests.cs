using CredsBroker;
using CredsForDevs.ServiceDefaults;
using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsMcp.Tests.Support;
using FluentAssertions;

namespace CredsCli.Tests;

/// <summary>
/// <c>creds db &lt;name&gt;</c>, run as a program: the word was posted as typed, no window knows an action "db", and the person was
/// told that the name is not enabled.
/// </summary>
public sealed class CallByNameTests : IDisposable
{
    private readonly string _root = HostProcess.TempDirectory("cli-by-name");

    public void Dispose() => HostProcess.Remove(_root);

    [Fact]
    public async Task A_query_by_name_reaches_the_window_and_its_answer_comes_back()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var broker = new StubBroker((line, _) => line switch
        {
            "GET /v1/health" => (200, StubBroker.HealthBody),
            "POST /v1/alias/query" => (200, """{"exitCode":0,"stdout":"42\n","stderr":"","timedOut":false,"truncated":false}"""),
            _ => (404, """{"error":{"code":"not-found","message":"no such route"}}"""),
        });
        var endpoints = Path.Combine(_root, "endpoints");
        broker.Announce(endpoints);
        var env = new Dictionary<string, string>
        {
            ["HOME"] = _root,
            [CredsLogging.DirectoryVariable] = _root,
            [Endpoints.DirectoryOverrideVariable] = endpoints,
        };

        using var host = HostProcess.Start("creds", ["db", "orders", "--", "select 42"], env);
        using var reaper = HostProcess.KillOnDispose(host);
        var stdout = host.StandardOutput.ReadToEndAsync(ct);
        var stderr = host.StandardError.ReadToEndAsync(ct);
        (await HostProcess.ExitsWithinAsync(host, TimeSpan.FromSeconds(30), ct)).Should().BeTrue();

        (await stdout.WaitAsync(TimeSpan.FromSeconds(10), ct)).Should().Be("42\n", await stderr);
        host.ExitCode.Should().Be(0);
    }
}
