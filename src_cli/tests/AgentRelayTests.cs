using System.Net.Sockets;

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
    public async Task ASocketNobodyIsServingIsStale()
    {
        // The common case after a crash: the socket outlives the process. Refusing it would mean a
        // manual cleanup every time, which is how a relay becomes something people stop using.
        Assert.SkipWhen(OperatingSystem.IsWindows(), "the relay runs inside WSL by design and refuses Windows");
        var path = DeadSocket();

        (await AgentRelay.LookAsync(path)).Should().Be(AgentRelay.SocketOccupant.DeadSocket);
    }

    [Fact]
    public async Task ALinkToADeadSocketIsNotTheRelaysToRemove()
    {
        // Somebody made that link: a relay binds a socket, never a link. Following it would call it a corpse.
        Assert.SkipWhen(OperatingSystem.IsWindows(), "the relay runs inside WSL by design and refuses Windows");
        var target = DeadSocket();
        var link = target + ".l";
        File.CreateSymbolicLink(link, target);

        (await AgentRelay.LookAsync(link)).Should().Be(AgentRelay.SocketOccupant.SomethingElse);
    }

    [Fact]
    public async Task ALiveDatagramSocketIsNotStale()
    {
        // It is a socket and a stream dial fails on it, but somebody serves it: only a REFUSED dial is a corpse.
        Assert.SkipWhen(OperatingSystem.IsWindows(), "the relay runs inside WSL by design and refuses Windows");
        var path = SocketSites.Path(_owned, SocketSites.Corpse);
        using var server = new Socket(AddressFamily.Unix, SocketType.Dgram, ProtocolType.Unspecified);
        server.Bind(new UnixDomainSocketEndPoint(path));

        (await AgentRelay.LookAsync(path)).Should().Be(AgentRelay.SocketOccupant.SomethingElse);
    }

    /// <summary>A socket file with nobody listening, as a killed relay leaves it.</summary>
    private string DeadSocket()
    {
        // The name is SHORT and the length is asserted, because these tests are about what is at a path
        // and not about the length limit: macOS's temporary directory alone nearly fills it.
        var path = SocketSites.Path(_owned, SocketSites.Corpse);
        var bound = path + ".b";
        SocketSites.Bytes(bound).Should().BeLessThanOrEqualTo(AgentRelay.MaxSocketPathBytes, "a longer path cannot be bound on this platform");
        using (var socket = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified))
        {
            socket.Bind(new UnixDomainSocketEndPoint(bound));
            // Bound and never listening: a dial is refused, as after a crash. A listener would live on for a moment in a child that a parallel
            // test is just starting (it holds a copy of every handle until its exec), and the dial would then find a live server.
            // .NET removes the path it bound when the socket closes; a crash does not. A rename keeps the file.
            File.Move(bound, path);
        }
        Path.Exists(path).Should().BeTrue("the ended listener's socket file stays");
        return path;
    }
}
