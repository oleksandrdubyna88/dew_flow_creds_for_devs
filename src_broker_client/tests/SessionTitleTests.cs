using System.Text;
using CredsBroker;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;

namespace CredsBroker.Tests;

/// <summary>
/// The title on a Claude Code tab, read from the tail of its transcript — and every way that read
/// must refuse to go further than the title.
/// </summary>
/// <remarks>
/// <para>Two kinds of test. The pure ones drive <see cref="SessionTitle.FromTail"/> with bytes. The
/// ones about what is OPENED use real files in a per-test temp folder standing in for a home
/// directory — never a file of the person running the suite — because "only the tail is read" is a
/// claim about the production reader and a fake reader cannot make it.</para>
/// </remarks>
public sealed class SessionTitleTests : IDisposable
{
    private const string Session = "52d1b29a-c2e7-486f-95c4-04dff314ff37";
    private const string Pid = "4242";

    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();
    private readonly string _home;

    public SessionTitleTests() => _home = _owned.Dir("title");

    public void Dispose() => _owned.Dispose();

    private string Cwd => Path.Combine(_home, "work", "my repo");

    private static string Custom(string title) => $$"""{"type":"custom-title","customTitle":"{{title}}","sessionId":"{{Session}}"}""";

    private static string User(string text) => $$$"""{"type":"user","message":{"role":"user","content":"{{{text}}}"}}""";

    private static (string Custom, string Ai) Tail(params string[] lines) =>
        SessionTitle.FromTail(Encoding.UTF8.GetBytes(string.Join('\n', lines) + "\n"), isWholeFile: true);

    private static Func<string, string?> Env(params (string Name, string? Value)[] pairs) =>
        name => pairs.FirstOrDefault(p => p.Name == name).Value;

    /// <summary>Claude Code's variables, as an MCP server it spawned sees them.</summary>
    private static (string, string?)[] ClaudeEnv => [("CLAUDE_CODE_SESSION_ID", Session), ("CLAUDE_PID", Pid)];

    private string TranscriptPath => SessionTitle.TranscriptPath(_home, Cwd, Session)!;

    private void WriteRegistry(string json)
    {
        var path = CallerIdentity.SessionFilePath(Pid, _home)!;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, json);
    }

    private void WriteRegistry() =>
        WriteRegistry($$"""{"pid":{{Pid}},"sessionId":"{{Session}}","cwd":"{{System.Text.Json.JsonEncodedText.Encode(Cwd)}}","name":"myrepo-d4","nameSource":"derived"}""");

    private void WriteTranscript(string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(TranscriptPath)!);
        File.WriteAllText(TranscriptPath, content);
    }

    private static string? ReadIfThere(string path) => File.Exists(path) ? File.ReadAllText(path) : null;

    /// <summary>The real sources, remembering every path they were asked for.</summary>
    private sealed class Recording
    {
        internal List<string> Asked { get; } = [];

        internal TranscriptSources Sources => new(
            (path, max) =>
            {
                Asked.Add(path);
                return TranscriptSources.Files.ReadTail(path, max);
            },
            (path, max) =>
            {
                Asked.Add(path);
                return TranscriptSources.Files.ReadSmall(path, max);
            });
    }

    private string TitleVia(Func<string, string?> env, Recording? recording = null) =>
        CallerIdentity.TabTitle(env, ReadIfThere, (recording ?? new Recording()).Sources, _home);

    // ---- nothing of the conversation (T-S6, T-S7) ------------------------------------------

    [Fact]
    public void No_line_of_the_conversation_ever_becomes_the_title()
    {
        // A person's message that QUOTES a title record is a JSON string: its quotes are escaped. An
        // assistant's tool call carries a real nested object of that shape. A record type that only
        // starts with the right letters. None of them is a title line, and the answer is empty.
        var quoted = User("""{\"type\":\"custom-title\",\"customTitle\":\"PWNED\"}""");
        var nested = """{"type":"assistant","message":{"content":[{"type":"tool_use","input":{"type":"custom-title","customTitle":"PWNED2"}}]}}""";
        var lookalike = """{"type":"custom-title-evil","customTitle":"PWNED3"}""";
        var indented = """ {"type":"custom-title","customTitle":"PWNED4"}""";

        var (custom, ai) = Tail(quoted, nested, lookalike, indented);

        custom.Should().BeEmpty();
        ai.Should().BeEmpty();
    }

    /// <summary>
    /// Measured 2026-09-24: a shell command run by Codex inside a Claude Code terminal carries BOTH
    /// agents' variables, and the ladder would answer Claude Code's.
    /// </summary>
    [Theory]
    [InlineData("CODEX_THREAD_ID", "01a0d266-e785-70a2-9ef6-04538e30476e")]
    [InlineData("CODEX_SESSION_ID", "01a0d266-e785-70a2-9ef6-04538e30476e")]
    [InlineData("GEMINI_CLI", "1")]
    public void Claude_Codes_variables_inherited_by_another_agent_open_no_transcript(string marker, string value)
    {
        WriteRegistry();
        WriteTranscript(Custom("the OUTER tab's title") + "\n");
        var recording = new Recording();

        TitleVia(Env([.. ClaudeEnv, (marker, value)]), recording).Should().BeEmpty();
        recording.Asked.Should().BeEmpty("a wrong title is a convincing wrong label on another agent's call");
    }
}
