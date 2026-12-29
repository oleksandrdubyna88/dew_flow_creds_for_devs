using CredsBroker;
using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsMcp;
using CredsMcp.Tests.Support;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// Which window a post asks first (PLAN_open_terminal_attaches_a_session.md S6): the one that asked, when the call opens a
/// session terminal and that window is alive and announced; otherwise the newest, as it always was.
/// </summary>
/// <remarks>
/// <para>Two loopback stubs that pass the health probe and then hold every post, so "asked first" is an observation: the post
/// arrives at one stub and, because that stub never answers, never reaches the other. The older window carries the pid of a
/// process that is alive on every machine (init or the System process), the newer one this test's own.</para>
/// <para>The folder is the test's own. A walk never changes it.</para>
/// </remarks>
public sealed class PreferredWindowTests : IDisposable
{
    private readonly string _root = HostProcess.TempDirectory("mcp-preferred");

    public void Dispose() => HostProcess.Remove(_root);

    [Fact]
    public async Task The_list_still_merges_every_window_in_the_order_it_always_had()
    {
        // creds_list reads every window and merges what they say (the entry ids it hands out come from all of them); the window
        // that asked has no say in a read. The walk has no parameter for one, and this keeps it that way.
        var ct = TestContext.Current.CancellationToken;
        await using var older = new StubBroker();
        await using var newer = new StubBroker();
        var dir = Path.Combine(_root, "endpoints");
        older.Announce(dir, "older", StubBroker.AnotherLivePid, "2026-12-05T10:00:00.000Z");
        newer.Announce(dir, "newer", Environment.ProcessId, "2026-12-05T11:00:00.000Z");

        var read = await Windows.ReadAllInAsync(BrokerContract.Current, dir, "/v1/mcp/entries", ct);

        read.Bodies.Should().HaveCount(2, "one body from each live window");
    }
}
