using CredsBroker;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// What this binary decides before it decides anything else — including whether to relay.
/// </summary>
/// <remarks>
/// The consequence worth a test is the one that is not obvious from reading <c>Main</c>: help and
/// a usage error are answered on the side the person ran, WSL or not. Both halves print the same
/// sentence, so launching a Windows process to produce it would only make the release smoke check
/// — which is <c>--help | grep creds_list</c> — slower and able to fail for a new reason.
/// </remarks>
public sealed class StartupTests
{
    [Fact]
    public void A_forwarded_caller_record_is_a_session_and_the_record_is_handed_on_as_it_came()
    {
        // The Linux half of the WSL bridge computed it; this half must not recompute it (its own
        // environment belongs to wsl.exe, and a pid in it would name somebody else's session).
        var record = new CallerRecord(string.Empty, "98bf9f23", "coffeebar-d6", "CoffeeBar");
        var encoded = CallerIdentity.Encode(record);

        Program.Classify([CallerForwarding.Flag, encoded]).Should().Be(Program.Startup.Serve);
        Program.ForwardedCaller([CallerForwarding.Flag, encoded]).Should().Be(encoded);
        CallerIdentity.Decode(Program.ForwardedCaller([CallerForwarding.Flag, encoded])).Should().Be(record);
        Program.ForwardedCaller([]).Should().BeNull("a plain start computes its own record");
    }

    [Fact]
    public void The_caller_and_the_window_travel_together_in_either_order()
    {
        Program.Classify([CallerForwarding.Flag, "abc", WindowForwarding.Flag, "7"]).Should().Be(Program.Startup.Serve);
        Program.Classify([WindowForwarding.Flag, "7", CallerForwarding.Flag, "abc"]).Should().Be(Program.Startup.Serve);
        Program.ForwardedCaller([WindowForwarding.Flag, "7", CallerForwarding.Flag, "abc"]).Should().Be("abc");
        Program.ForwardedWindow([CallerForwarding.Flag, "abc", WindowForwarding.Flag, "7"]).Should().Be(7);
        Program.ForwardedWindow([CallerForwarding.Flag, "abc"]).Should().BeNull();
        Program.ForwardedWindow([]).Should().BeNull();
    }
}
