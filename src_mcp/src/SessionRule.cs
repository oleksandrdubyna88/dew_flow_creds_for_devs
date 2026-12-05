using System.Text.Json;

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

    internal const string OldWindowHint = "Ask the person to update the CredsForDevs extension and to close that terminal, then call again.";

    /// <summary>
    /// The sentence that refuses the two optional arguments, or null when they may be sent. A null argument is "not sent";
    /// an empty or blank text is sent and wrong. The name is judged first, then the mode, then a mode that stands alone.
    /// </summary>
    internal static string? Refusal(string? session, string? sessionMode)
    {
        if (session is not null && !IsName(session))
        {
            return BadName;
        }

        if (sessionMode is not null && sessionMode is not (CreateOrAttach or AttachOnly))
        {
            return BadMode;
        }

        return session is null && sessionMode is not null ? ModeNeedsSession : null;
    }

    private static bool IsName(string text) =>
        text.Length is >= 1 and <= NameMax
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
}
