using System.Text.Json;
using System.Text.Json.Nodes;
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
    public void The_tool_says_that_opened_means_the_editor_created_the_terminal_and_where_a_failure_shows()
    {
        Tool.Description.Should().Contain("`opened` means the editor created the terminal.");
        Tool.Description.Should().Contain("It does not mean that ssh started, that ssh connected or that tmux attached.");
        Tool.Description.Should().Contain("A launch failure shows in that terminal; a later failure closes the tab with ssh's exit code.");
        Tool.Description.Should().NotContain("terminal process was started");
    }

    [Fact]
    public void The_tool_says_that_a_name_cannot_begin_with_a_dash_and_the_rule_agrees()
    {
        Tool.Description.Should().Contain("and it cannot begin with \"-\"");
        SessionRule.Refusal("-work", null).Should().Be(SessionRule.BadName);
        SessionRule.Refusal("work-", null).Should().BeNull();
    }

    // ---- the strict `start` request (PLAN_open_terminal_attaches_a_session.md section 16) ----------------------------------------------------

    private const string Id = "123e4567-e89b-12d3-a456-426614174000";

    private static JsonNode? Start(string json) => JsonNode.Parse(json);

    [Fact]
    public void The_six_start_sentences_are_the_windows_own_word_for_word()
    {
        SessionRule.StartNeedsSession.Should().Be("start needs session.");
        SessionRule.StartAttachOnly.Should().Be("start cannot be used with sessionMode \"attach-only\": a reconnect never starts anything.");
        SessionRule.StartBadShape.Should().Be("start must be an object with the fields program, resume, folder, name, sessionId and resumeIfSaved only.");
        SessionRule.StartBadProgram.Should().Be("start.program must be \"claude\".");
        SessionRule.StartBadResume.Should().Be("start.resume must be a session id: 8-4-4-4-12 hexadecimal digits.");
        SessionRule.StartBadFolder.Should().Be("start.folder must be an absolute path on the host: it starts with \"/\", has 1 to 1024 characters, and uses only letters, digits, spaces and these characters: / . _ - + @");
    }

    [Theory]
    [InlineData("""{"program":"claude"}""")]
    [InlineData("""{"program":"claude","resume":"123e4567-e89b-12d3-a456-426614174000"}""")]
    [InlineData("""{"program":"claude","resume":"123E4567-E89B-12D3-A456-426614174000","folder":"/srv/my app"}""")]
    [InlineData("""{"program":"claude","folder":"/"}""")]
    [InlineData("""{"program":"claude","folder":"/opt/a-b_c.d+e@f"}""")]
    public void A_good_start_is_sent(string start)
    {
        SessionRule.Refusal("work", null, Start(start)).Should().BeNull();
        SessionRule.Refusal("work", SessionRule.CreateOrAttach, Start(start)).Should().BeNull();
    }

    [Fact]
    public void A_start_folder_of_1024_characters_is_sent_and_one_of_1025_is_refused()
    {
        var fit = new JsonObject { ["program"] = "claude", ["folder"] = "/" + new string('a', 1023) };
        var over = new JsonObject { ["program"] = "claude", ["folder"] = "/" + new string('a', 1024) };

        SessionRule.Refusal("work", null, fit).Should().BeNull();
        SessionRule.Refusal("work", null, over).Should().Be(SessionRule.StartBadFolder);
    }

    [Theory]
    [InlineData("""{"program":"Claude"}""")]
    [InlineData("""{"program":"claude "}""")]
    [InlineData("""{"program":"bash"}""")]
    [InlineData("""{"program":""}""")]
    [InlineData("""{"program":null}""")]
    [InlineData("""{"program":1}""")]
    [InlineData("""{"program":["claude"]}""")]
    [InlineData("""{}""")]
    public void Any_program_but_claude_is_refused_and_the_sentence_names_the_legal_one(string start)
    {
        SessionRule.Refusal("work", null, Start(start)).Should().Be(SessionRule.StartBadProgram);
    }

    [Theory]
    [InlineData("")]
    [InlineData("123e4567-e89b-12d3-a456-42661417400")]
    [InlineData("123e4567-e89b-12d3-a456-4266141740000")]
    [InlineData("123e4567e89b12d3a456426614174000")]
    [InlineData("123e4567-e89b-12d3-a456-42661417400g")]
    [InlineData("-23e4567-e89b-12d3-a456-426614174000")]
    [InlineData(" 123e4567-e89b-12d3-a456-426614174000")]
    [InlineData("123e4567-e89b-12d3-a456-426614174000\n")]
    [InlineData("123e4567-e89b-12d3-a456-426614174000;id")]
    [InlineData("\uff4523e4567-e89b-12d3-a456-426614174000")]
    [InlineData("123e4567-e89b-12d3-a456-42661417400\u0660")]
    public void A_resume_that_is_not_an_id_is_refused(string resume)
    {
        var start = new JsonObject { ["program"] = "claude", ["resume"] = resume };

        SessionRule.Refusal("work", null, start).Should().Be(SessionRule.StartBadResume);
    }

    [Theory]
    [InlineData("""{"program":"claude","resume":null}""")]
    [InlineData("""{"program":"claude","resume":7}""")]
    [InlineData("""{"program":"claude","resume":{}}""")]
    public void A_resume_that_is_not_text_is_refused(string start)
    {
        SessionRule.Refusal("work", null, Start(start)).Should().Be(SessionRule.StartBadResume);
    }

    [Theory]
    [InlineData("-x")]
    [InlineData("a#{pane_id}")]
    [InlineData("/data/a#{pane_id}")]
    [InlineData("/data/a'b")]
    [InlineData("/data/$(id)")]
    [InlineData("/data/$HOME")]
    [InlineData("/data/`id`")]
    [InlineData("/data/a\"b")]
    [InlineData("/data/a\\b")]
    [InlineData("/data/a;id")]
    [InlineData("/data/a&b")]
    [InlineData("/data/a|b")]
    [InlineData("/data/*")]
    [InlineData("/data/a\nb")]
    [InlineData("/data/a\n")]
    [InlineData("/data/a\rb")]
    [InlineData("/data/a\tb")]
    [InlineData("/data/a\0b")]
    [InlineData("/data/a\u001bb")]
    [InlineData("tmp/a")]
    [InlineData("./a")]
    [InlineData("~/a")]
    [InlineData("-")]
    [InlineData("")]
    [InlineData("C:\\Users\\me")]
    [InlineData("/data/caf\u00e9")]
    [InlineData("/data/\u0440\u0430\u0431\u043e\u0442\u0430")]
    public void A_folder_outside_the_alphabet_or_not_absolute_is_refused(string folder)
    {
        var start = new JsonObject { ["program"] = "claude", ["folder"] = folder };

        SessionRule.Refusal("work", null, start).Should().Be(SessionRule.StartBadFolder);
    }

    [Theory]
    [InlineData("""{"program":"claude","folder":null}""")]
    [InlineData("""{"program":"claude","folder":7}""")]
    [InlineData("""{"program":"claude","folder":["/data"]}""")]
    public void A_folder_that_is_not_text_is_refused(string start)
    {
        SessionRule.Refusal("work", null, Start(start)).Should().Be(SessionRule.StartBadFolder);
    }

    [Theory]
    [InlineData("\"claude\"")]
    [InlineData("7")]
    [InlineData("true")]
    [InlineData("[]")]
    [InlineData("""[{"program":"claude"}]""")]
    [InlineData("""{"program":"claude","args":["--x"]}""")]
    [InlineData("""{"program":"claude","Program":"claude"}""")]
    [InlineData("""{"program":"claude","env":{}}""")]
    [InlineData("""{"program":"claude","":"x"}""")]
    public void A_start_that_is_not_an_object_of_the_known_fields_is_refused(string start)
    {
        SessionRule.Refusal("work", null, Start(start)).Should().Be(SessionRule.StartBadShape);
    }

    [Fact]
    public void Start_needs_a_session_and_is_refused_with_attach_only()
    {
        var start = Start("""{"program":"claude"}""");

        SessionRule.Refusal(null, null, start).Should().Be(SessionRule.StartNeedsSession);
        SessionRule.Refusal("work", SessionRule.AttachOnly, start).Should().Be(SessionRule.StartAttachOnly);
        SessionRule.Refusal("work", SessionRule.AttachOnly, Start("{}")).Should().Be(SessionRule.StartAttachOnly, "the mode is judged before the shape");
        SessionRule.Refusal(null, SessionRule.AttachOnly, start).Should().Be(SessionRule.ModeNeedsSession, "a mode alone is said first");
    }

    [Fact]
    public void The_older_refusals_are_still_said_first()
    {
        SessionRule.Refusal("a b", "nonsense", Start("""{"program":"x"}""")).Should().Be(SessionRule.BadName);
        SessionRule.Refusal("work", "nonsense", Start("""{"program":"x"}""")).Should().Be(SessionRule.BadMode);
        SessionRule.Refusal("work", null, Start("""{"program":"x","resume":"x","folder":"x"}""")).Should().Be(SessionRule.StartBadProgram);
        SessionRule.Refusal("work", null, Start("""{"program":"claude","resume":"x","folder":"x"}""")).Should().Be(SessionRule.StartBadResume);
    }

    [Fact]
    public void The_body_carries_start_with_the_id_in_lower_case_and_no_field_that_was_not_sent()
    {
        var sent = new JsonObject { ["program"] = "claude", ["resume"] = Id.ToUpperInvariant(), ["folder"] = "/srv/x" };
        var body = UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", "work", null, sent);

        Keys(body).Should().Equal("entry", "session", "start", "caller");
        using var doc = JsonDocument.Parse(body);
        var start = doc.RootElement.GetProperty("start");
        start.EnumerateObject().Select(p => p.Name).Should().Equal("program", "resume", "folder");
        start.GetProperty("resume").GetString().Should().Be(Id);

        using var only = JsonDocument.Parse(UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", "work", null, Start("""{"program":"claude"}""")));
        only.RootElement.GetProperty("start").EnumerateObject().Select(p => p.Name).Should().Equal("program");
    }

    [Fact]
    public void A_call_without_start_is_the_wire_it_was()
    {
        Keys(UseTools.TerminalBody(BrokerContract.Current, Caller, "e-1", "work", SessionRule.AttachOnly, null)).Should().Equal("entry", "session", "sessionMode", "caller");
    }

    [Theory]
    [InlineData("""{"program":"claude","folder":"/data/$(id)"}""", "start.folder must be")]
    [InlineData("""{"program":"bash"}""", "start.program must be")]
    public async Task A_bad_start_answers_the_sentence_and_posts_nothing(string start, string begin)
    {
        var answer = await UseTools.TerminalAsync(BrokerContract.Current, Tool, Caller, "e-1", "work", null, TestContext.Current.CancellationToken, null, Start(start));

        using var doc = JsonDocument.Parse(answer);
        doc.RootElement.GetProperty("error").GetString().Should().StartWith(begin);
        Answer.From(answer).IsError.Should().BeTrue();
    }

    [Fact]
    public void A_window_that_echoes_the_start_has_its_body_passed_on_whole()
    {
        var sent = Start("""{"program":"claude","resume":"123E4567-E89B-12D3-A456-426614174000","folder":"/srv/x"}""");
        const string body = """{"opened":true,"session":"work","sessionMode":"create-or-attach","start":{"program":"claude","resume":"123e4567-e89b-12d3-a456-426614174000","folder":"/srv/x"},"reused":false,"terminal":"vm-1 [work]","window":{"pid":1,"remote":""}}""";

        UseTools.TerminalAnswer(new BrokerReply(200, body), "work", sent).Should().Be(body);
    }

    [Theory]
    [InlineData("""{"opened":true,"session":"work"}""")]
    [InlineData("""{"opened":true,"session":"work","start":null}""")]
    [InlineData("""{"opened":true,"session":"work","start":{"program":"claude"}}""")]
    [InlineData("""{"opened":true,"session":"work","start":{"program":"claude","resume":"123e4567-e89b-12d3-a456-426614174000","folder":"/srv/other"}}""")]
    [InlineData("""{"opened":true,"session":"work","start":{"program":"claude","resume":"123e4567-e89b-12d3-a456-426614174000","folder":"/srv/x","args":"x"}}""")]
    [InlineData("""{"opened":true,"session":"work","start":"claude"}""")]
    public void A_200_that_does_not_echo_the_start_is_an_older_window_and_says_claude_was_not_started(string body)
    {
        var sent = Start("""{"program":"claude","resume":"123e4567-e89b-12d3-a456-426614174000","folder":"/srv/x"}""");

        var answer = UseTools.TerminalAnswer(new BrokerReply(200, body), "work", sent);

        using var doc = JsonDocument.Parse(answer);
        doc.RootElement.GetProperty("error").GetString().Should().Be(SessionRule.OldWindowStartError);
        doc.RootElement.GetProperty("hint").GetString().Should().Be(SessionRule.OldWindowHint);
        Answer.From(answer).IsError.Should().BeTrue();
    }

    [Fact]
    public void An_older_window_than_the_session_is_still_named_first()
    {
        var answer = UseTools.TerminalAnswer(new BrokerReply(200, """{"opened":true}"""), "work", Start("""{"program":"claude"}"""));

        using var doc = JsonDocument.Parse(answer);
        doc.RootElement.GetProperty("error").GetString().Should().Be(SessionRule.OldWindowError);
    }

    [Fact]
    public void The_old_window_sentence_of_start_says_that_claude_was_not_started()
    {
        SessionRule.OldWindowStartError.Should().Be("A terminal opened and attached the tmux session, but that window's CredsForDevs is older than the start argument, so Claude Code was not started.");
    }

    [Fact]
    public void The_tool_says_what_start_does_and_what_it_does_not()
    {
        Tool.Description.Should().Contain("`start` (optional)");
        Tool.Description.Should().Contain("only with `session`");
        Tool.Description.Should().Contain("`program` is \"claude\"");
        Tool.Description.Should().Contain("`resume`");
        Tool.Description.Should().Contain("`folder`");
        Tool.Description.Should().Contain("a new session starts Claude Code");
        Tool.Description.Should().Contain("an existing session is only attached");
        Tool.Description.Should().Contain("never with `sessionMode: \"attach-only\"`");
        Tool.Description.Should().Contain("answer echoes `start`");
    }
}
