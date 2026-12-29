using System.Text;

using CredsBroker;
using CredsCli;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;

namespace CredsCli.Tests;

/// <summary>
/// The relay's decisions that can be made without a socket: where it listens, and which
/// announced address it is willing to dial.
/// </summary>
/// <remarks>
/// What these cannot cover is whether the agent ANSWERS — that is a fact about another process,
/// on the other side of a kernel boundary, and asserting it here would be the mistake phase 4a
/// was. It is covered by <c>scripts/wsl-agent-relay-itest.cjs</c>, which drives the real
/// <c>ssh-add</c> and <c>ssh-keygen -Y sign</c> inside WSL against the real agent.
/// </remarks>
public sealed class AgentRelayTests : IDisposable
{
    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    [Fact]
    public async Task AFileNobodyIsServingIsStale()
    {
        // The common case after a crash: the file outlives the process. Refusing it would mean a
        // manual cleanup every time, which is how a relay becomes something people stop using.
        //
        // The name is SHORT and the length is asserted, because this test is about a corpse and not
        // about the length limit — and it used to be about both by accident. A 32-character GUID
        // under macOS's temporary directory came to 105 characters, one over that platform's cap,
        // so the endpoint's constructor threw before the question was ever asked. It failed on both
        // macOS legs of the 1.7.0 release and blocked the CLI from publishing.
        var path = SocketSites.Path(_owned, SocketSites.Corpse);
        SocketSites.Bytes(path).Should().BeLessThanOrEqualTo(
            AgentRelay.MaxSocketPathBytes,
            "this test is about a corpse, not about the path limit — see APathTooLongForASocketIsNotStale (UTF-8 bytes, on this platform)");
        await File.WriteAllTextAsync(path, string.Empty, TestContext.Current.CancellationToken);
        try
        {
            (await AgentRelay.IsStaleAsync(path)).Should().BeTrue();
        }
        finally
        {
            File.Delete(path);
        }
    }
}
