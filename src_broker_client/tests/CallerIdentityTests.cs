using System.Text;
using CredsBroker;
using FluentAssertions;

namespace CredsBroker.Tests;

/// <summary>
/// Who is calling, as the two binaries work it out — and every way that working-out can fail.
/// </summary>
/// <remarks>
/// <para>The record is a LABEL. Nothing here decides anything with it; what these tests pin is
/// that the label is built from the right sources in the right order, that a missing or hostile
/// source leaves a field empty rather than throwing, and — the one rule with a security shape —
/// that the session-file read opens exactly one file under <c>~/.claude/sessions/</c> and never
/// another, because <c>.key</c> files live in that directory.</para>
/// <para>Every source is injected: the environment is a function, the file is a function, the
/// home and the process folder are strings. No test here touches a filesystem.</para>
/// </remarks>
public sealed class CallerIdentityTests
{
    private const string Home = "/home/dev";
    private const string Session = "98bf9f23-81ff-4bba-beaf-1fd8269ddc97";

    private static Func<string, string?> Env(params (string Name, string? Value)[] pairs) =>
        name => pairs.FirstOrDefault(p => p.Name == name).Value;

    /// <summary>A file reader that remembers every path it was asked for.</summary>
    private sealed class RecordingReader(string? content)
    {
        internal List<string> Asked { get; } = [];

        internal string? Read(string path)
        {
            Asked.Add(path);
            return content;
        }
    }

    private const string GoodFile =
        """{"pid":29960,"sessionId":"98bf9f23-81ff-4bba-beaf-1fd8269ddc97","cwd":"d:\\src\\CoffeeBar","name":"coffeebar-d6","nameSource":"derived","kind":"interactive","version":"2.1.268"}""";

    [Theory]
    [InlineData("{not json")]
    [InlineData("[1,2,3]")]
    [InlineData("42")]
    [InlineData("\"a string\"")]
    [InlineData("null")]
    [InlineData("")]
    [InlineData("{\"name\":7,\"cwd\":[\"x\"]}")]
    public void A_malformed_or_wrong_shaped_file_yields_empty_fields_and_throws_nothing(string content)
    {
        var act = () => CallerIdentity.Build("", Env(("CLAUDE_CODE_SESSION_ID", Session), ("CLAUDE_PID", "29960")), _ => content, Home, "/x/CoffeeBar");

        var record = act.Should().NotThrow().Subject;
        record.SessionName.Should().BeEmpty();
        record.Cwd.Should().Be("CoffeeBar");
    }

    [Fact]
    public void A_forwarded_record_from_an_older_half_without_a_tab_title_decodes_to_an_empty_title_not_null()
    {
        // An old Linux half of the WSL bridge sends the four-field object. The fifth must come back
        // as "", because every consumer reads it as a string.
        var older = System.Buffers.Text.Base64Url.EncodeToString(
            Encoding.UTF8.GetBytes("""{"agent":"","session":"98bf9f23","sessionName":"coffeebar-d6","cwd":"CoffeeBar"}"""));

        var record = CallerIdentity.Decode(older);

        record.TabTitle.Should().NotBeNull().And.BeEmpty();
        record.Session.Should().Be("98bf9f23");
    }

    // ---- the code round of 2026-09-12 -------------------------------------------------------

    /// <summary>
    /// The registry belongs to ONE product, so only that product's session id may open it.
    /// </summary>
    /// <remarks>
    /// Found independently by two reviewers. <c>CLAUDE_PID</c> is inherited by everything Claude
    /// Code spawns — a terminal, a shell, another vendor's CLI started inside one — so a Codex or
    /// Gemini session running there has its OWN session id and somebody else's pid beside it.
    /// Opening the registry on the strength of any rung attributed one agent's session name and
    /// folder to another agent's call, in the label a person reads before allowing a credential.
    /// </remarks>
    [Fact]
    public void Another_agents_session_never_opens_Claude_Codes_registry_even_with_its_pid_inherited()
    {
        var reader = new RecordingReader(GoodFile);

        var record = CallerIdentity.Build(
            "creds CLI",
            Env(("CODEX_SESSION_ID", "codex-1"), ("CLAUDE_PID", "29960")),
            reader.Read,
            Home,
            "/home/dev/other-repo");

        reader.Asked.Should().BeEmpty("the registry is Claude Code's, and this is not its session");
        record.SessionName.Should().BeEmpty();
        record.Session.Should().Be("codex-1");
        record.Cwd.Should().Be("other-repo", "the folder falls back to this process's own");
    }
}
