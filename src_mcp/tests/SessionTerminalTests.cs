using System.Text.Json;
using CredsBroker;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// <c>creds_open_terminal</c> with a tmux session (PLAN_open_terminal_attaches_a_session.md, S5).
/// </summary>
/// <remarks>
/// <para>What these pin: the body's key set (the entry, the session and its mode only when sent, the caller), the name
/// rule with the window's three sentences word for word, that a bad name is refused before anything is posted, and that
/// a 200 with no echo of the session is an old window's plain shell and is named as one.</para>
/// <para>The wire itself, against a real window, is <c>scripts/creds-mcp-itest.cjs</c>.</para>
/// </remarks>
public sealed class SessionTerminalTests
{
    private static readonly CallerRecord Caller = new("Claude Code 2.1.268", "98bf9f23", "coffeebar-d6", "CoffeeBar");

    private static readonly UseTools.UseTool Tool = UseTools.All.Single(t => t.Name == "creds_open_terminal");

    private static string[] Keys(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return [.. doc.RootElement.EnumerateObject().Select(p => p.Name)];
    }

    [Fact]
    public void The_three_sentences_are_the_windows_own_word_for_word()
    {
        SessionRule.BadName.Should().Be("session must be 1 to 64 characters: letters, digits, \"_\" and \"-\", and it must not start with \"-\".");
        SessionRule.BadMode.Should().Be("sessionMode must be \"create-or-attach\" or \"attach-only\".");
        SessionRule.ModeNeedsSession.Should().Be("sessionMode needs session.");
        SessionRule.OldWindowError.Should().Be("A terminal opened, but it is a plain shell and not the tmux session: that window's CredsForDevs is older than the session argument.");
        SessionRule.OldWindowHint.Should().Be("Ask the person to update the CredsForDevs extension and to close that terminal, then call again.");
    }

    [Theory]
    [InlineData("work")]
    [InlineData("a")]
    [InlineData("_x")]
    [InlineData("Work_1-b")]
    [InlineData("9lives")]
    public void A_name_of_the_alphabet_is_sent(string session)
    {
        SessionRule.Refusal(session, null).Should().BeNull();
        SessionRule.Refusal(session, SessionRule.AttachOnly).Should().BeNull();
        SessionRule.Refusal(session, SessionRule.CreateOrAttach).Should().BeNull();
    }

    [Theory]
    [InlineData("a b")]
    [InlineData("a'b")]
    [InlineData("a\"b")]
    [InlineData("a;b")]
    [InlineData("a$b")]
    [InlineData("a.b")]
    [InlineData("a:b")]
    [InlineData("a=b")]
    [InlineData("a`b")]
    [InlineData("-work")]
    [InlineData("work\n")]
    [InlineData("work\r")]
    [InlineData("wörk")]
    [InlineData("")]
    [InlineData("   ")]
    public void A_name_outside_the_alphabet_is_refused_with_the_sentence(string session)
    {
        SessionRule.Refusal(session, null).Should().Be(SessionRule.BadName);
    }

    [Fact]
    public void Sixty_four_characters_are_sent_and_sixty_five_are_refused()
    {
        SessionRule.Refusal(new string('a', 64), null).Should().BeNull();
        SessionRule.Refusal(new string('a', 65), null).Should().Be(SessionRule.BadName);
    }

    [Theory]
    [InlineData("attach")]
    [InlineData("")]
    [InlineData("ATTACH-ONLY")]
    [InlineData("attach-only ")]
    public void A_mode_that_is_not_one_of_the_two_words_is_refused(string mode)
    {
        SessionRule.Refusal("work", mode).Should().Be(SessionRule.BadMode);
    }

    [Fact]
    public void A_mode_without_a_session_is_refused_and_a_bad_name_is_judged_first()
    {
        SessionRule.Refusal(null, SessionRule.AttachOnly).Should().Be(SessionRule.ModeNeedsSession);
        SessionRule.Refusal(null, "nonsense").Should().Be(SessionRule.BadMode, "the mode is judged before it is found to stand alone");
        SessionRule.Refusal("a b", "nonsense").Should().Be(SessionRule.BadName, "the name is judged first");
        SessionRule.Refusal(null, null).Should().BeNull("neither is sent: today's call");
    }

    [Fact]
    public void A_terminal_body_is_the_entry_the_session_its_mode_and_the_caller_and_nothing_else()
    {
        var body = UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", "work", SessionRule.AttachOnly);

        Keys(body).Should().Equal("entry", "session", "sessionMode", "caller");
        using var doc = JsonDocument.Parse(body);
        doc.RootElement.GetProperty("session").GetString().Should().Be("work");
        doc.RootElement.GetProperty("sessionMode").GetString().Should().Be("attach-only");
    }

    [Fact]
    public void A_session_without_a_mode_sends_no_mode_and_the_default_is_the_windows()
    {
        Keys(UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", "work", null)).Should().Equal("entry", "session", "caller");
    }

    [Fact]
    public void A_call_without_a_session_is_the_old_wire_byte_for_byte()
    {
        var old = UseTools.Body(BrokerContract.Current, Caller, "e-1", null, null);

        UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", null, null).Should().Be(old);
        UseTools.TerminalBody(BrokerContract.Current, CallerRecord.Empty, "e-1", null, null).Should().Be("""{"entry":"e-1"}""");
    }

    [Theory]
    [InlineData("a b", null, "session must be 1 to 64 characters: letters, digits, \"_\" and \"-\", and it must not start with \"-\".")]
    [InlineData("work", "nonsense", "sessionMode must be \"create-or-attach\" or \"attach-only\".")]
    [InlineData(null, "attach-only", "sessionMode needs session.")]
    public async Task A_bad_argument_answers_the_sentence_and_posts_nothing(string? session, string? mode, string sentence)
    {
        // `Windows.PostAsync` is never reached: with no window announced the answer would be "No CredsForDevs window
        // answered", which is a different sentence. The refusal comes from here, before the walk of the windows.
        var answer = await UseTools.TerminalAsync(BrokerContract.Current, Tool, Caller, "e-1", session, mode, TestContext.Current.CancellationToken);

        using var doc = JsonDocument.Parse(answer);
        doc.RootElement.GetProperty("error").GetString().Should().Be(sentence);
        doc.RootElement.GetProperty("hint").GetString().Should().NotBeNullOrEmpty();
        Answer.From(answer).IsError.Should().BeTrue("a refusal is flagged for the client");
    }

    [Fact]
    public async Task An_empty_entry_id_is_still_refused_first()
    {
        var answer = await UseTools.TerminalAsync(BrokerContract.Current, Tool, Caller, " ", "work", null, TestContext.Current.CancellationToken);

        answer.Should().Contain("No entry id was given");
    }

    [Fact]
    public void A_window_that_echoes_the_session_has_its_body_passed_on_whole()
    {
        const string body = """{"opened":true,"session":"work","sessionMode":"create-or-attach","reused":false,"terminal":"vm-1 [work]","window":{"pid":12345,"remote":"wsl"}}""";

        UseTools.TerminalAnswer(new BrokerReply(200, body), "work").Should().Be(body);
    }

    [Theory]
    [InlineData("""{"opened":true}""")]
    [InlineData("""{"opened":true,"session":"other"}""")]
    [InlineData("""{"opened":true,"session":null}""")]
    [InlineData("""{"opened":true,"session":7}""")]
    [InlineData("[]")]
    [InlineData("not json")]
    [InlineData("")]
    public void A_200_with_no_echo_of_the_session_is_an_old_windows_plain_shell(string body)
    {
        var answer = UseTools.TerminalAnswer(new BrokerReply(200, body), "work");

        using var doc = JsonDocument.Parse(answer);
        doc.RootElement.GetProperty("error").GetString().Should().Be(SessionRule.OldWindowError);
        doc.RootElement.GetProperty("hint").GetString().Should().Be(SessionRule.OldWindowHint);
        Answer.From(answer).IsError.Should().BeTrue();
    }

    [Fact]
    public void A_call_without_a_session_passes_the_windows_answer_whatever_it_holds()
    {
        UseTools.TerminalAnswer(new BrokerReply(200, """{"opened":true}"""), null).Should().Be("""{"opened":true}""");
    }

    [Fact]
    public void A_refusal_of_the_window_is_passed_on_in_its_own_words()
    {
        var refusal = """{"error":{"code":"denied","message":"The person declined."}}""";

        var answer = UseTools.TerminalAnswer(new BrokerReply(403, refusal), "work");

        answer.Should().Contain("The person declined.");
        answer.Should().NotContain(SessionRule.OldWindowError);
    }

    [Fact]
    public void The_tool_says_what_session_does_and_where_the_terminal_may_open()
    {
        Tool.Description.Should().Contain("`session` (optional)");
        Tool.Description.Should().Contain("tmux new-session -A -s <session>");
        Tool.Description.Should().Contain("attach-only");
        Tool.Description.Should().Contain("never a window in Restricted Mode");
        Tool.Description.Should().Contain("approves");
    }

    [Fact]
    public void The_tool_says_that_opened_is_a_started_process_and_where_a_later_failure_shows()
    {
        Tool.Description.Should().Contain("`opened` means the terminal process was started");
        Tool.Description.Should().Contain("not that ssh connected or that tmux attached");
        Tool.Description.Should().Contain("VS Code, where the tab closes with ssh's exit code");
    }

    [Fact]
    public void The_tool_says_that_a_name_cannot_begin_with_a_dash_and_the_rule_agrees()
    {
        Tool.Description.Should().Contain("and it cannot begin with \"-\"");
        SessionRule.Refusal("-work", null).Should().Be(SessionRule.BadName);
        SessionRule.Refusal("work-", null).Should().BeNull();
    }
}
