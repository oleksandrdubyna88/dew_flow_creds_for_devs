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
    public void No_arguments_is_the_only_way_to_speak_the_protocol()
    {
        Program.Classify([]).Should().Be(Program.Startup.Serve);
    }

    [Theory]
    [InlineData("--help")]
    [InlineData("-h")]
    [InlineData("help")]
    public void The_three_spellings_of_help_are_all_answered_here(string spelling)
    {
        Program.Classify([spelling]).Should().Be(Program.Startup.Help);
    }

    [Fact]
    public void Anything_else_is_a_usage_error_rather_than_a_session()
    {
        // Never Serve: an argument this build does not know must not become a relayed session
        // that fails on the other side with a different message.
        Program.Classify(["--stdio"]).Should().Be(Program.Startup.Usage);
        Program.Classify(["serve", "--help"]).Should().Be(Program.Startup.Usage);
    }

    [Fact]
    public void Help_is_only_help_when_it_comes_first()
    {
        Program.Classify(["--verbose", "--help"]).Should().Be(Program.Startup.Usage);
    }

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
    public void The_caller_flag_takes_exactly_one_value_and_everything_else_stays_a_usage_error()
    {
        Program.Classify([CallerForwarding.Flag]).Should().Be(Program.Startup.Usage);
        Program.Classify([CallerForwarding.Flag, "abc", "extra"]).Should().Be(Program.Startup.Usage);
        Program.Classify(["--nonsense"]).Should().Be(Program.Startup.Usage);
        Program.Classify(["--caller=abc"]).Should().Be(Program.Startup.Usage);
    }

    [Fact]
    public void A_malformed_forwarded_record_serves_with_an_empty_label_rather_than_dying()
    {
        // The old-Windows-half problem in reverse: a value this build cannot read must not turn a
        // session into a usage error, because that would be a dead server, not a degradation.
        Program.Classify([CallerForwarding.Flag, "not base64!!"]).Should().Be(Program.Startup.Serve);
        CallerIdentity.Decode("not base64!!").Should().Be(CallerRecord.Empty);
    }

    [Fact]
    public void The_help_text_names_the_flag_because_the_probe_reads_it_there()
    {
        // The Linux half runs `creds-mcp.exe --help` once per session and passes `--caller` only
        // when the text names it. Rename the flag in one place and an old Windows half is handed
        // an argument it refuses — a dead bridge, not a degraded one.
        Program.HelpText.Should().Contain(CallerForwarding.Flag);
        Program.HelpText.Should().Contain("creds_list", "the release smoke check greps for this");
    }

    [Fact]
    public void The_instructions_send_an_agent_to_the_catalogue_before_the_point_clients_cut_them()
    {
        // One sentence, not the table (plan §4.3): clients have been seen truncating server
        // instructions at about 2 KiB, and this block is already longer than that — so the
        // sentence only helps if it lands before the cut.
        var sentence = Program.Instructions.IndexOf("call creds_kinds and creds_kind_help", StringComparison.Ordinal);

        sentence.Should().BeGreaterThan(0, "the instructions name the catalogue tools");
        System.Text.Encoding.UTF8.GetByteCount(Program.Instructions[..sentence]).Should().BeLessThan(2048 - 64);
        Program.Instructions.Should().Contain("`holds` and `fields`");
    }

    // ---- --window: the window that asked, forwarded by the Linux half (S6) ----------------------------------------

    [Theory]
    [InlineData("--window", "4242")]
    public void A_forwarded_window_number_is_a_serve_with_the_number_read_back(string flag, string value)
    {
        Program.Classify([flag, value]).Should().Be(Program.Startup.Serve);
        Program.ForwardedWindow([flag, value]).Should().Be(4242);
        Program.ForwardedCaller([flag, value]).Should().BeNull("the window is not the caller record");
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

    [Fact]
    public void A_window_flag_without_its_value_or_repeated_or_mixed_with_anything_else_stays_a_usage_error()
    {
        Program.Classify([WindowForwarding.Flag]).Should().Be(Program.Startup.Usage);
        Program.Classify([WindowForwarding.Flag, "7", "extra"]).Should().Be(Program.Startup.Usage);
        Program.Classify([WindowForwarding.Flag, "7", WindowForwarding.Flag, "8"]).Should().Be(Program.Startup.Usage);
        Program.Classify([CallerForwarding.Flag, "a", CallerForwarding.Flag, "b"]).Should().Be(Program.Startup.Usage);
        Program.Classify([WindowForwarding.Flag + "=7"]).Should().Be(Program.Startup.Usage);
        Program.Classify([WindowForwarding.Flag, "7", "--nonsense", "x"]).Should().Be(Program.Startup.Usage);
    }

    [Theory]
    [InlineData("abc")]
    [InlineData("-3")]
    [InlineData("0")]
    [InlineData("99999999999")]
    [InlineData("")]
    public void A_malformed_window_number_still_serves_and_names_no_window(string value)
    {
        // The Linux half sends digits; anything else is somebody else's argument list. It must not stop the server.
        Program.Classify([WindowForwarding.Flag, value]).Should().Be(Program.Startup.Serve);
        Program.ForwardedWindow([WindowForwarding.Flag, value]).Should().BeNull();
    }
}
