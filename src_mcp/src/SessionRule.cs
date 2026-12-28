using System.Text.Json;
using System.Text.Json.Nodes;

namespace CredsMcp;

/// <summary>
/// The name of a tmux session and the way of attaching it, as <c>creds_open_terminal</c> takes them
/// (PLAN_open_terminal_attaches_a_session.md section 6.1, D3, D5).
/// </summary>
/// <remarks>
/// <para>The same rule the window keeps in <c>sshSessionCommand.ts</c>, written down a second time because the
/// two binaries ship on their own clocks: this side refuses a bad name before anything is posted, and the
/// window refuses it again before any dialog. The three sentences are word for word the window's, and the
/// scenario test compares them with the window's own answer.</para>
/// <para>The name is the only text of the caller's that reaches the remote command, so it is checked against
/// an alphabet and never escaped. It is checked character by character and not with a regular expression: an
/// end anchor of a .NET pattern also matches before a final newline, and a name with one would pass.</para>
/// </remarks>
internal static class SessionRule
{
    internal const string CreateOrAttach = "create-or-attach";
    internal const string AttachOnly = "attach-only";
    internal const int NameMax = 64;

    internal const string BadName = "session must be 1 to 64 characters: letters, digits, \"_\" and \"-\", and it must not start with \"-\".";
    internal const string BadMode = "sessionMode must be \"create-or-attach\" or \"attach-only\".";
    internal const string ModeNeedsSession = "sessionMode needs session.";

    internal const string OldWindowError =
        "A terminal opened, but it is a plain shell and not the tmux session: that window's CredsForDevs is older than the session argument.";

    internal const string StartNeedsSession = "start needs session.";
    internal const string StartAttachOnly = "start cannot be used with sessionMode \"attach-only\": a reconnect never starts anything.";
    internal const string StartBadShape = "start must be an object with the fields program, resume, folder, name, sessionId and resumeIfSaved only.";
    internal const string StartBadName = "start.name must be 1 to 64 characters: letters, digits, \"_\" and \"-\", and it must not start with \"-\".";
    internal const string StartBadSessionId = "start.sessionId must be a session id: 8-4-4-4-12 hexadecimal digits.";
    internal const string StartBadResumeIfSaved = "start.resumeIfSaved must be true or false.";
    internal const string StartResumeIfSavedNeedsId = "start.resumeIfSaved needs start.sessionId.";
    internal const string StartBothIds = "start takes resume or sessionId, not both.";

    /// <summary>What a window of 1.28.0 answers to a field of <c>start</c> it does not know, as it shipped.</summary>
    private const string ShippedShape = "start must be an object with the fields program, resume and folder only.";

    internal const string OldWindowFieldsError =
        "Nothing was opened: that window's CredsForDevs is older than the start fields name, sessionId and resumeIfSaved.";

    internal const string OldWindowFieldsHint = "Ask the person to update the CredsForDevs extension, then call again, or call without those fields.";

    /// <summary>What the window says when the person did not allow a call (<c>GRANT_NOT_ALLOWED</c> of <c>brokerRequests.ts</c>; a test holds the two together).</summary>
    internal const string GrantNotAllowed = "The human did not allow this grant.";
    internal const string StartBadProgram = "start.program must be \"claude\".";
    internal const string StartBadResume = "start.resume must be a session id: 8-4-4-4-12 hexadecimal digits.";
    internal const string StartBadFolder =
        "start.folder must be an absolute path on the host: it starts with \"/\", has 1 to 1024 characters, and uses only letters, digits, spaces and these characters: / . _ - + @";

    internal const string OldWindowStartError =
        "A terminal opened and attached the tmux session, but that window's CredsForDevs is older than the start argument, so Claude Code was not started.";

    internal const int FolderMax = 1024;

    internal const string EndTakesNoStart = "creds_end_session takes entry and session only: it ends a session and starts none.";

    private const string ProgramKey = "program";

    private const string ResumeKey = "resume";

    private const string FolderKey = "folder";

    private const string NameKey = "name";

    private const string SessionIdKey = "sessionId";

    private const string ResumeIfSavedKey = "resumeIfSaved";

    internal const string ClaudeProgram = "claude";

    /// <summary>The fields only a window newer than 1.28.0 knows.</summary>
    private static readonly string[] NewKeys = [NameKey, SessionIdKey, ResumeIfSavedKey];

    /// <summary>The fields of <c>start</c>, in the order of the window's own list and of the tool's schema, which is built from this list.</summary>
    internal static readonly string[] Keys = [ProgramKey, ResumeKey, FolderKey, .. NewKeys];

    /// <summary>The optional text fields with their test and sentence, in the order they are judged.</summary>
    private static readonly (string Key, Func<string?, bool> Passes, string Sentence)[] TextRules =
    [
        (ResumeKey, IsId, StartBadResume),
        (FolderKey, IsFolder, StartBadFolder),
        (NameKey, IsName, StartBadName),
        (SessionIdKey, IsId, StartBadSessionId),
    ];

    internal const string OldWindowHint = "Ask the person to update the CredsForDevs extension and to close that terminal, then call again.";

    /// <summary>
    /// The sentence that refuses the two optional arguments, or null when they may be sent. A null argument is "not sent";
    /// an empty or blank text is sent and wrong. The name is judged first, then the mode, then a mode that stands alone.
    /// </summary>
    internal static string? Refusal(string? session, string? sessionMode, JsonNode? start = null)
    {
        if (session is not null && !IsName(session))
        {
            return BadName;
        }

        if (sessionMode is not null && sessionMode is not (CreateOrAttach or AttachOnly))
        {
            return BadMode;
        }

        return session is null && sessionMode is not null ? ModeNeedsSession : StartRefusal(session, sessionMode, start);
    }

    /// <summary>
    /// The sentence that refuses <c>start</c>, or null. Judged in the window's order: a session to start in, a mode that starts, the shape, the
    /// program, the id, the folder. A null node is "not sent"; inside the object a null is sent and wrong.
    /// </summary>
    private static string? StartRefusal(string? session, string? sessionMode, JsonNode? start)
    {
        if (start is null)
        {
            return null;
        }

        if (session is null)
        {
            return StartNeedsSession;
        }

        if (sessionMode == AttachOnly)
        {
            return StartAttachOnly;
        }

        return start is JsonObject fields && fields.All(pair => Keys.Contains(pair.Key, StringComparer.Ordinal)) ? FieldsRefusal(fields) : StartBadShape;
    }

    /// <summary>Each field on its own, in the window's order, then the fields against each other.</summary>
    private static string? FieldsRefusal(JsonObject fields) =>
        TextOf(fields, ProgramKey) != ClaudeProgram ? StartBadProgram : OptionalRefusal(fields) ?? TogetherRefusal(fields);

    /// <summary>The optional fields one by one, in the window's order: the first that was sent and is wrong.</summary>
    private static string? OptionalRefusal(JsonObject fields) =>
        TextRules.Select(rule => SentRefusal(fields, rule.Key, rule.Passes, rule.Sentence)).FirstOrDefault(said => said is not null)
        ?? FlagRefusal(fields);

    private static string? FlagRefusal(JsonObject fields) =>
        fields.ContainsKey(ResumeIfSavedKey) && FlagOf(fields, ResumeIfSavedKey) is null ? StartBadResumeIfSaved : null;

    /// <summary>A field that was sent (a null counts as sent and wrong) must be text that passes its test.</summary>
    private static string? SentRefusal(JsonObject fields, string key, Func<string?, bool> passes, string sentence) =>
        !fields.ContainsKey(key) || passes(TextOf(fields, key)) ? null : sentence;

    private static string? TogetherRefusal(JsonObject fields)
    {
        if (FlagOf(fields, ResumeIfSavedKey) is true && !fields.ContainsKey(SessionIdKey))
        {
            return StartResumeIfSavedNeedsId;
        }

        return fields.ContainsKey(ResumeKey) && fields.ContainsKey(SessionIdKey) ? StartBothIds : null;
    }

    /// <summary>The flag of a field, or null when it is missing, null, or not a boolean.</summary>
    private static bool? FlagOf(JsonObject fields, string key) =>
        fields.TryGetPropertyValue(key, out var node) && node is JsonValue value && value.TryGetValue<bool>(out var flag) ? flag : null;

    /// <summary>The text of a field, or null when it is missing, null, or not text.</summary>
    private static string? TextOf(JsonObject fields, string key) =>
        fields.TryGetPropertyValue(key, out var node) && node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    /// <summary>8-4-4-4-12 hexadecimal digits, ASCII only.</summary>
    private static bool IsId(string? text) =>
        text is { Length: 36 }
        && text.Select((c, i) => i is 8 or 13 or 18 or 23 ? c == '-' : char.IsAsciiHexDigit(c)).All(ok => ok);

    /// <summary>An absolute path of letters, digits, spaces and `/ . _ - + @`, 1 to 1024 characters. Checked character by character.</summary>
    private static bool IsFolder(string? text) =>
        text is { Length: >= 1 and <= FolderMax } && text[0] == '/' && text.All(c => char.IsAsciiLetterOrDigit(c) || c is ' ' or '.' or '_' or '+' or '@' or '/' or '-');

    /// <summary>
    /// The start as it goes on the wire and as the window must echo it: the program, the ids in lower case, the other fields as sent, each
    /// only when it was sent, and <c>resumeIfSaved</c> only when it is true. Call only after <see cref="Refusal"/> passed.
    /// </summary>
    internal static JsonObject? Normalised(JsonNode? start)
    {
        if (start is not JsonObject fields)
        {
            return null;
        }

        var wire = new JsonObject { [ProgramKey] = ClaudeProgram };
        foreach (var key in Keys.Where(key => key != ProgramKey))
        {
            if (TextOf(fields, key) is { } text)
            {
                wire[key] = key is ResumeKey or SessionIdKey ? text.ToLowerInvariant() : text;
            }
        }

        if (FlagOf(fields, ResumeIfSavedKey) is true)
        {
            wire[ResumeIfSavedKey] = true;
        }

        return wire;
    }

    /// <summary>
    /// Whether a refusal is the one of a window that does not know a field this call sent: 1.28.0 refuses it by its own shape sentence,
    /// before anything opens.
    /// </summary>
    internal static bool IsOlderThanTheFields(string? message, JsonNode? start) =>
        message == ShippedShape && start is JsonObject fields && NewKeys.Any(fields.ContainsKey);

    internal static bool IsName(string? text) =>
        text is { Length: >= 1 and <= NameMax }
        && text[0] != '-'
        && text.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');

    /// <summary>
    /// Whether a 200 answer to a session call says the window knew the argument: a window older than the
    /// argument ignores it and opens a plain shell, and the only sign is that it never echoes the name back.
    /// A body that is not an object with the same <c>session</c> text counts as no echo.
    /// </summary>
    internal static bool Echoes(string body, string session)
    {
        try
        {
            using var doc = JsonDocument.Parse(body);
            return doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("session", out var echoed)
                && echoed.ValueKind == JsonValueKind.String
                && echoed.GetString() == session;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    /// <summary>
    /// Whether a 200 answer to a call with <c>start</c> carries it back: an object with exactly the fields that were sent (see
    /// <see cref="Normalised"/>) and the same texts. A window older than the argument ignores it and says nothing of it.
    /// </summary>
    internal static bool EchoesStart(string body, JsonObject sent)
    {
        try
        {
            using var doc = JsonDocument.Parse(body);
            return doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("start", out var echoed)
                && JsonNode.DeepEquals(JsonNode.Parse(echoed.GetRawText()), sent);
        }
        catch (JsonException)
        {
            return false;
        }
    }
}
