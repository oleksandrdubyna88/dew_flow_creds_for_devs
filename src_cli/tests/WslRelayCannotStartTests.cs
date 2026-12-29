using CredsBroker;
using FluentAssertions;
using Xunit;

namespace CredsCli.Tests;

/// <summary>
/// The general WSL relay (every verb but <c>relay</c> and <c>config</c>): a Windows binary that cannot be started is
/// <c>toolMissing</c>, and the note names where the extension keeps creds.exe (#196).
/// </summary>
public sealed class WslRelayCannotStartTests
{
    private static readonly BrokerContract Contract = BrokerContract.Current;

    [Fact]
    public void A_relay_that_starts_returns_the_windows_exit_and_says_nothing()
    {
        var notes = new List<string>();
        IReadOnlyList<string>? seen = null;

        var exit = Program.RelayToWindows(a => { seen = a; return 7; }, ["list", "--json"], Contract, notes.Add);

        exit.Should().Be(7);
        seen.Should().Equal("list", "--json");
        notes.Should().BeEmpty();
    }
}
