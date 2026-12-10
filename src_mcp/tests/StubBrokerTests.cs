using System.Net.Sockets;
using CredsMcp.Tests.Support;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// The stub window must stop cleanly at any moment — including the one right after it took a connection,
/// when its accept loop is on its way to the next accept.
/// </summary>
/// <remarks>
/// <para>Measured once, on a Linux CI job (PR #472, run 47871200732):
/// <c>ToolCancellationTests.The_read_walk_answers_from_a_live_window_in_process</c> failed in its dispose with
/// <c>InvalidOperationException: Not listening. You must call the Start() method</c>. It is the race
/// <see cref="CountingListenerTests"/> pins for the other listener helper: <c>DisposeAsync</c> stopped the
/// listener while the accept loop was still running, and a loop that had just served the probe started its next
/// accept on a stopped listener.</para>
/// <para>The helper now ends the loop first and has no catch for either exception, so any meeting with a stopped
/// listener fails this test. The rounds are a bounded repeat: the race has no seam to force it from outside.</para>
/// </remarks>
public sealed class StubBrokerTests
{
    private const int Rounds = 300;

    [Fact]
    public async Task Disposing_right_after_a_connection_never_throws()
    {
        var ct = TestContext.Current.CancellationToken;
        for (var round = 0; round < Rounds; round++)
        {
            var broker = new StubBroker();
            try
            {
                using var client = new TcpClient();
                await client.ConnectAsync("127.0.0.1", broker.Port, ct);
            }
            finally
            {
                var dispose = async () => await broker.DisposeAsync();
                await dispose.Should().NotThrowAsync($"round {round} of {Rounds}: the helper stopped while its loop was between two accepts");
            }
        }
    }
}
