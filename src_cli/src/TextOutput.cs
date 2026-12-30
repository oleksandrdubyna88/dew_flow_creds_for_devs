using System.Text;

namespace CredsCli;

/// <summary>
/// What <c>creds</c> writes text in, for every verb: a config document, a password in it, a name, a remote
/// command's output. Whatever reads it instead of a person gets UTF-8, whatever the console's code page is (#530).
/// </summary>
/// <remarks>
/// <para><b>A redirected stream</b> (a pipe, a file): UTF-8 without a byte-order mark, and nothing translated. On Windows
/// the runtime's own writer would use the console's code page and write <c>?</c> for every character that page does
/// not have, with exit 0.</para>
/// <para><b>A Windows console</b>: with <see cref="Encoding.Unicode"/> the runtime writes through <c>WriteConsoleW</c>.
/// It is the one encoding whose setter leaves the console's code page alone, and that page is the person's: it
/// outlives this process.</para>
/// </remarks>
internal static class TextOutput
{
    /// <summary>Call once, before anything is written.</summary>
    internal static void UseUtf8()
    {
        // The console first: setting the encoding may drop a writer made before it.
        if (OperatingSystem.IsWindows() && !(Console.IsOutputRedirected && Console.IsErrorRedirected))
        {
            Console.OutputEncoding = Encoding.Unicode;
        }

        if (Console.IsOutputRedirected)
        {
            Console.SetOut(Utf8Over(Console.OpenStandardOutput()));
        }

        if (Console.IsErrorRedirected)
        {
            Console.SetError(Utf8Over(Console.OpenStandardError()));
        }
    }

    private static StreamWriter Utf8Over(Stream stream) =>
        new(stream, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false)) { AutoFlush = true };
}
