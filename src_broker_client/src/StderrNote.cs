using System.Collections.Concurrent;

namespace CredsBroker;

/// <summary>
/// The one form of a diagnostic line on stderr, shared by the CLI and by what the broker client itself must say.
/// </summary>
/// <remarks>
/// Stderr only: stdout is the caller's — a config document, a relayed stream — and is never touched from here.
/// </remarks>
public static class StderrNote
{
    /// <summary>What every line starts with, so a person reading mixed output can tell whose it is.</summary>
    public const string Prefix = "[creds-for-devs] ";

    /// <summary>Writes one line.</summary>
    public static void Write(string message) => Console.Error.WriteLine(Prefix + message);

    /// <summary>The process-wide writer that says each text once.</summary>
    public static OnceNotes Once { get; } = new(Write);
}

/// <summary>
/// Writes each distinct text once for its lifetime.
/// </summary>
/// <remarks>
/// For a note about a state that every launch meets again: <c>creds config</c> launches twice, and <c>creds relay</c>
/// launches once per connection for hours. What it remembers is bounded by the texts its callers can produce — for
/// the pointer file, one path and a fixed list of reasons — not by how often they are said.
/// </remarks>
public sealed class OnceNotes(Action<string> write)
{
    private readonly ConcurrentDictionary<string, byte> _written = new(StringComparer.Ordinal);

    /// <summary>Writes <paramref name="message"/> unless this instance has written the same text before.</summary>
    public void Write(string message)
    {
        if (_written.TryAdd(message, 0))
        {
            write(message);
        }
    }
}
