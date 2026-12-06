namespace CredsBroker;

/// <summary>What reading a pointer file answered — a value, never an exception: a missing or broken pointer is expected.</summary>
public abstract record PointerRead
{
    private PointerRead()
    {
    }

    /// <summary>No file, or no directory: the state of everyone who never wrote one. Silent.</summary>
    public sealed record Absent : PointerRead;

    /// <summary>The file's text, as read (at most <see cref="WindowsPointer.MaxBytes"/> bytes).</summary>
    public sealed record Content(string Text) : PointerRead;

    /// <summary>The file is there and cannot serve; <paramref name="Reason"/> finishes the sentence "is ignored: …" and names no content.</summary>
    public sealed record Unusable(string Reason) : PointerRead;
}

/// <summary>What the file a pointer names is, to this process.</summary>
public enum PointerTarget
{
    /// <summary>An existing file this process may execute.</summary>
    Runnable,

    /// <summary>Nothing there (no such name, or a link to nothing).</summary>
    Missing,

    /// <summary>An existing file this process may not execute.</summary>
    NotExecutable,

    /// <summary>Something that is there and is not a regular file: a directory, a FIFO, a device, a socket.</summary>
    NotAFile,
}

/// <summary>The binary one resolution answered, and the note to write when a pointer was there and was ignored.</summary>
public readonly record struct WindowsBinaryResolution(string Binary, string? Note);

/// <summary>
/// The pointer rung of one binary's bridge: where its pointer file is, how it is read, and what its target is.
/// </summary>
/// <param name="Path">The pointer file's path, or <c>null</c> when there is none on this machine (no rung).</param>
/// <param name="Read">Reads the pointer file at a path.</param>
/// <param name="Inspect">Says what the file the pointer names is to this process.</param>
public sealed record WindowsPointerRung(Func<string?> Path, Func<string, PointerRead> Read, Func<string, PointerTarget> Inspect)
{
    /// <summary>The real rung: this process's environment and the real files. No rung where <see cref="WindowsPointerFiles.Supported"/> is false.</summary>
    public static WindowsPointerRung ForThisMachine { get; } = new(
        () => WindowsPointerFiles.Supported ? WindowsPointer.PointerPath(Environment.GetEnvironmentVariable) : null,
        WindowsPointerFiles.Read,
        WindowsPointerFiles.Inspect);

    /// <summary>The rung of a binary that has none: no path, so nothing is ever read.</summary>
    internal static WindowsPointerRung None { get; } = new(() => null, _ => new PointerRead.Absent(), _ => PointerTarget.Missing);
}

/// <summary>
/// The pointer file: where a Linux <c>creds</c> inside WSL is TOLD where the Windows <c>creds.exe</c> is.
/// </summary>
/// <remarks>
/// <para><b>Told, never guessed.</b> The Windows binary lives where the person's editor put it; from Linux that path
/// can only be guessed (<c>/mnt/c/…</c>, the user's name, the editor's build). A file the person — or, later, the
/// extension — writes holds the answer <c>wslpath</c> gave, and is read at each launch, so it has none of the lag of a
/// PATH inherited once (research/architecture.md, "The MCP server inside WSL").</para>
/// <para>The names here are the ONE copy: the reader, the setup command, the could-not-start sentence and the help
/// marker are built from them.</para>
/// </remarks>
public static class WindowsPointer
{
    /// <summary>The directory below the config home.</summary>
    public const string DirectoryName = "creds";

    /// <summary>The pointer file's name.</summary>
    public const string FileName = "windows-binary";

    /// <summary>
    /// The pointer's path below the config home. Its VALUE is a contract: the help text carries it, and the
    /// extension's stale check reads the help for it to learn whether a Linux <c>creds</c> knows the pointer.
    /// </summary>
    public const string Marker = DirectoryName + "/" + FileName;

    /// <summary>Linux <c>PATH_MAX</c>: a pointer holds one path, so a longer file is not a pointer.</summary>
    public const int MaxBytes = 4096;

    /// <summary>The config-home variable of the XDG base directory specification.</summary>
    public const string ConfigHomeVariable = "XDG_CONFIG_HOME";

    /// <summary>
    /// The pointer file's path: below <c>XDG_CONFIG_HOME</c> when that is an absolute path, else below
    /// <c>$HOME/.config</c> when <c>HOME</c> is an absolute path, else <c>null</c> — no rung.
    /// </summary>
    /// <remarks>
    /// A relative <c>XDG_CONFIG_HOME</c> is ignored, as the specification says: it would be read against the caller's
    /// working directory, where any repository could plant the file. Built with <c>/</c> by hand: this is a Linux
    /// path wherever the code is compiled.
    /// </remarks>
    public static string? PointerPath(Func<string, string?> env) =>
        ConfigHome(env) is { } home ? $"{home.TrimEnd('/')}/{Marker}" : null;

    private static string? ConfigHome(Func<string, string?> env)
    {
        if (env(ConfigHomeVariable) is { } xdg && IsAbsolute(xdg))
        {
            return xdg;
        }

        return env(HomeVariable) is { } home && IsAbsolute(home) ? $"{home.TrimEnd('/')}/{HomeConfigDirectory}" : null;
    }

    private const string HomeVariable = "HOME";
    private const string HomeConfigDirectory = ".config";

    private static bool IsAbsolute(string path) => path.StartsWith('/');

    /// <summary>The first line of a pointer's text as a path, or the reason it holds none.</summary>
    /// <remarks>
    /// Absolute only. A relative path would resolve against the caller's working directory, where any repository
    /// could plant the binary a credential CLI then starts; the same rule catches a Windows path written without
    /// <c>wslpath</c>.
    /// </remarks>
    internal static (string? Path, string? Reason) Parse(string text)
    {
        if (text.Length > MaxBytes)
        {
            return (null, TooLong);
        }

        var end = text.IndexOf('\n');
        var line = (end < 0 ? text : text[..end]).Trim();
        if (line.Length == 0)
        {
            return (null, "its first line is empty");
        }

        if (!IsAbsolute(line))
        {
            return (null, "its first line is not an absolute path (it must start with /)");
        }

        return line.Contains('\0') ? (null, "its first line holds a character no path can hold") : (line, null);
    }

    /// <summary>The reason for a file past <see cref="MaxBytes"/>, shared by the reader and by <see cref="Parse"/>.</summary>
    internal static readonly string TooLong = $"it is longer than {MaxBytes} bytes";

    /// <summary>The reason for a pointer whose target is <paramref name="target"/>, or <c>null</c> when it can run.</summary>
    internal static string? WhyNot(PointerTarget target) => target switch
    {
        PointerTarget.Runnable => null,
        PointerTarget.Missing => "it names no existing file",
        PointerTarget.NotExecutable => "this process may not execute the file it names",
        PointerTarget.NotAFile => "what it names is not a regular file",
        _ => throw new ArgumentOutOfRangeException(nameof(target), target, "known: Runnable, Missing, NotExecutable, NotAFile"),
    };

    /// <summary>The note for a pointer that is there and is ignored: the file, the reason, what it must hold — never its content.</summary>
    internal static string IgnoredNote(string pointerPath, string reason, string binary) =>
        $"the pointer file {pointerPath} is ignored: {reason}. "
            + $"It must hold one line: the absolute path of {binary} as WSL sees it (`wslpath -u` converts the Windows path).";

    /// <summary>
    /// The one line a person runs inside the distribution to write the pointer. It ASKS for the Windows path of
    /// <c>creds.exe</c> and reads it from its input; the path is never part of the line.
    /// </summary>
    /// <remarks>
    /// <para>POSIX <c>sh</c>, in a subshell, so it neither leaves variables behind nor closes the person's shell. One
    /// constant: the sentence, the help and the README show the same text, and the tests run it. Three things it
    /// must get right, each pinned by a test that RUNS it:</para>
    /// <para>(1) <b>The reader's config home.</b> <c>${XDG_CONFIG_HOME:-$HOME/.config}</c> would follow a RELATIVE
    /// <c>XDG_CONFIG_HOME</c> into the working directory, where <see cref="PointerPath"/> never looks. The two
    /// <c>case</c>s are <see cref="PointerPath"/>'s rule; with neither absolute it stops and writes nothing.</para>
    /// <para>(2) <b>A working pointer is never emptied.</b> <c>wslpath … &gt; file</c> truncates the file before
    /// <c>wslpath</c> has run. Here <c>wslpath</c> answers first, an answer that is not an absolute path is refused,
    /// and the text goes to a temporary file in the same directory that is renamed over the pointer only when it is
    /// complete. A failure removes the temporary file. A run killed between the two steps can leave one
    /// temporary file of a path's length beside the pointer; nothing reads it.</para>
    /// <para>(3) <b>The Windows path is data.</b> A path a person pastes INTO a quoted place in a line ends the quotes
    /// at its first apostrophe (a folder named <c>O'Brien</c>) and the rest is read as shell. So the line prompts on
    /// stderr and takes one line of input with <c>IFS= read -r</c> — no word splitting, no backslash reading — and
    /// hands it to <c>wslpath</c> as one quoted argument after <c>--</c>, so a leading dash is not an option. One
    /// pair of double quotes around the whole is dropped: Explorer's "Copy as path" adds it, and no Windows path
    /// holds a double quote. An empty answer stops the line before <c>wslpath</c> is asked.</para>
    /// </remarks>
    public const string SetupCommand =
        "( case \"${XDG_CONFIG_HOME:-}\" in /*) d=$XDG_CONFIG_HOME ;; *) case \"${HOME:-}\" in /*) d=$HOME/.config ;; "
            + "*) echo 'creds: neither XDG_CONFIG_HOME nor HOME is an absolute path; nothing was written' >&2; exit 1 ;; esac ;; esac; "
            + "printf '%s' 'Windows path of creds.exe: ' >&2; IFS= read -r w; "
            + "case \"$w\" in \\\"*\\\") w=${w#\\\"}; w=${w%\\\"} ;; esac; "
            + "[ -n \"$w\" ] || { echo 'creds: no path was given; nothing was written' >&2; exit 1; }; "
            + "p=$(wslpath -u -- \"$w\") || exit 1; "
            + "case \"$p\" in /*) ;; *) echo 'creds: wslpath did not answer an absolute path; nothing was written' >&2; exit 1 ;; esac; "
            + "d=$d/" + DirectoryName + "; mkdir -p \"$d\" && t=$(mktemp \"$d/" + FileName + ".XXXXXX\") || exit 1; "
            + "if printf '%s\\n' \"$p\" > \"$t\" && mv -f \"$t\" \"$d/" + FileName + "\"; then :; else rm -f \"$t\"; exit 1; fi )";
}
