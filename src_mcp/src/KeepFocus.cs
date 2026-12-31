using System.Text.Json;
using System.Text.Json.Nodes;

namespace CredsMcp;

/// <summary>
/// What the answer to a terminal call with <c>keepFocus: true</c> says of it (#556).
/// </summary>
/// <remarks>
/// A window older than the field reads the fields it knows by name and ignores this one: it opens the terminal, gives it the focus and answers
/// 200. The call did what it is for, so it stays a success, and the missing echo is put into words for the caller.
/// </remarks>
internal static class KeepFocus
{
    internal const string Key = "keepFocus";
    internal const string SkippedKey = "keepFocusSkipped";

    internal const string Skipped =
        "The terminal is open, but that window's CredsForDevs is older than keepFocus, so the terminal took the keyboard focus. Ask the person to update the extension.";

    /// <summary>The answer as it came, or with <see cref="SkippedKey"/> when the field was asked for and a successful answer does not echo it.</summary>
    internal static string Said(string answer, bool asked)
    {
        if (!asked || Answer.IsRefusal(answer))
        {
            return answer;
        }

        try
        {
            return JsonNode.Parse(answer) is JsonObject body && !Echoed(body) ? Added(body) : answer;
        }
        catch (JsonException)
        {
            return answer;
        }
    }

    private static bool Echoed(JsonObject body) => body[Key] is JsonValue value && value.TryGetValue<bool>(out var kept) && kept;

    private static string Added(JsonObject body)
    {
        body[SkippedKey] = Skipped;
        return body.ToJsonString();
    }
}
