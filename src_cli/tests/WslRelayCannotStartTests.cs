using System.ComponentModel;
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
    public void A_binary_that_cannot_start_is_a_missing_tool_and_the_note_says_where_the_extension_keeps_it()
    {
        var notes = new List<string>();

        var exit = Program.RelayToWindows(_ => throw new Win32Exception(2, "No such file or directory"), ["list"], Contract, notes.Add);

        exit.Should().Be(Contract.Exit("toolMissing"));
        notes.Should().ContainSingle().Which.Should().Contain("No such file or directory").And.Contain("globalStorage");
    }

    [Fact]
    public void The_note_for_a_binary_that_cannot_start_names_the_pointer_file()
    {
        var notes = new List<string>();

        Program.RelayToWindows(_ => throw new Win32Exception(2, "No such file or directory"), ["list"], Contract, notes.Add);

        notes.Should().ContainSingle().Which.Should().Contain(WindowsPointer.Marker);
    }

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

    [Fact]
    public void Any_other_failure_is_not_turned_into_a_missing_tool()
    {
        var act = () => Program.RelayToWindows(_ => throw new IOException("pipe broke"), ["list"], Contract, _ => { });

        act.Should().Throw<IOException>();
    }
}
