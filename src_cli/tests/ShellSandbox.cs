using System.Text;
using CredsForDevs.ServiceDefaults.Tests.Support;

namespace CredsCli.Tests;

/// <summary>
/// The boundary a GENERATED shell command is run behind: bubblewrap (<c>bwrap</c>), holding nothing the caller did
/// not name.
/// </summary>
/// <remarks>
/// <para><b>Why.</b> A command the product prints is executed by its tests, not compared with a string — and a
/// generated command that is wrong can do whatever a shell can. So it runs where a wrong one finds nothing to harm
/// and cannot outlive its test.</para>
/// <para><b>What the box holds, and nothing else.</b> A root that is empty and read-only; the C library's folders,
/// read-only; a fresh <c>/dev</c> with the standard handful of devices; <c>sh</c> and the tools the caller names,
/// each bound as one file below <c>/usr/bin</c>; and ONE writable folder, the caller's owned one, at its own path.
/// No home, no <c>/mnt</c> (inside WSL that is the Windows disk, and interop starts Windows programs from it), no
/// <c>/run</c>, no <c>/proc</c>, no <c>/etc</c> but the loader's cache. No network: a network namespace of its own
/// with nothing brought up in it. A pid namespace of its own, tied to the launcher's life, so the end of the
/// launcher is the end of everything the command started. An environment that is exactly the caller's dictionary.</para>
/// <para><b>Bounds.</b> Wall time (the tree is killed at the bound); and, set by one line of this harness before
/// bubblewrap starts, CPU seconds, address space and the size of any file written. Each output stream is read to
/// its end and kept up to a cap, so an endless writer fills no memory here.</para>
/// <para><b>What it does not deny.</b> A program below the library folders can be started by its full path: those
/// folders are bound whole, since which libraries a tool loads differs by distribution. It would run in the same
/// box. And that the network is absent is the launcher's flag, not something a test here observes: with no tool
/// and no <c>/proc</c> in the box there is nothing to observe it with.</para>
/// <para><b>Where it cannot run</b> — no bubblewrap (macOS, Windows, a machine without the package), or a kernel
/// that refuses unprivileged namespaces — <see cref="UnavailableAsync"/> answers the reason and the test SKIPS with
/// it. The command is never run unboxed instead.</para>
/// </remarks>
internal static class ShellSandbox
{
    /// <summary>What a run came to. <see cref="Exit"/> is -1 when <see cref="TimedOut"/>.</summary>
    internal sealed record Ran(int Exit, string Stdout, string Stderr, bool TimedOut, bool OutputCut);

    /// <summary>The wall-time bound of a run that names none.</summary>
    internal static readonly TimeSpan DefaultBound = TimeSpan.FromSeconds(30);

    /// <summary>How many characters of each output stream are kept.</summary>
    internal const int OutputCap = 64 * 1024;

    /// <summary>How long the streams of a killed run may take to close.</summary>
    private static readonly TimeSpan DrainBound = TimeSpan.FromSeconds(10);

    /// <summary>
    /// The harness's own line, run before bubblewrap: 20 CPU seconds, 1 GiB of address space, 1 MiB per written file
    /// (<c>ulimit -f</c> counts 512-byte blocks). Hard limits: nothing started below can raise them.
    /// </summary>
    private const string Limits = "ulimit -t 20 && ulimit -v 1048576 && ulimit -f 2048 && exec \"$@\"";

    private static readonly string[] ToolFolders = ["/usr/bin", "/bin"];

    /// <summary>Bound before the links that point into them: on a merged-<c>/usr</c> system <c>/lib</c> is a link to <c>usr/lib</c>.</summary>
    private static readonly string[] LibraryFolders = ["/usr/lib", "/usr/lib64", "/lib", "/lib64"];

    /// <summary>
    /// <c>null</c> when a command can be boxed on this machine with <paramref name="tools"/>; otherwise why not, as a
    /// skip's reason. The last check is a real run of <c>:</c> in the box over <paramref name="owned"/>.
    /// </summary>
    internal static async Task<string?> UnavailableAsync(string owned, IReadOnlyList<string> tools, CancellationToken cancel)
    {
        if (!OperatingSystem.IsLinux())
        {
            return "the boundary a generated shell command runs behind is bubblewrap, which is Linux's";
        }

        if (Launcher() is null)
        {
            return "bubblewrap (bwrap) is not on the PATH, and a generated shell command is not run without its boundary";
        }

        if (tools.Append("sh").FirstOrDefault(tool => HostFile(tool) is null) is { } missing)
        {
            return $"this machine has no {missing} in {string.Join(" or ", ToolFolders)} to put in the box";
        }

        var probe = await RunAsync(":", string.Empty, owned, owned, new Dictionary<string, string>(), tools, DefaultBound, cancel);
        return probe is { Exit: 0, TimedOut: false }
            ? null
            : $"bubblewrap cannot make a box on this machine: {probe.Stderr.Split('\n')[0].Trim()} (exit {probe.Exit})";
    }

    /// <summary>
    /// Runs <paramref name="command"/> as <c>sh -c</c> in the box, with <paramref name="stdin"/> on its input.
    /// </summary>
    /// <param name="command">The generated text, exactly as the product gives it.</param>
    /// <param name="stdin">What the command reads; the input is closed after it.</param>
    /// <param name="owned">The one writable folder; it appears in the box at this same path.</param>
    /// <param name="workingDirectory">Where the command starts: <paramref name="owned"/> or a folder below it.</param>
    /// <param name="environment">The command's whole environment.</param>
    /// <param name="tools">The programs the command may start, beside <c>sh</c>, by name.</param>
    /// <param name="bound">The wall time after which the run is killed.</param>
    /// <param name="cancel">The test's cancellation.</param>
    internal static async Task<Ran> RunAsync(
        string command,
        string stdin,
        string owned,
        string workingDirectory,
        IReadOnlyDictionary<string, string> environment,
        IReadOnlyList<string> tools,
        TimeSpan bound,
        CancellationToken cancel)
    {
        var launcher = Launcher() ?? throw new InvalidOperationException("no bwrap on the PATH: ask UnavailableAsync first");
        List<string> argv = ["-c", Limits, "sh", launcher, "--unshare-all", "--die-with-parent", "--clearenv"];
        foreach (var (name, value) in environment)
        {
            argv.AddRange(["--setenv", name, value]);
        }

        foreach (var folder in LibraryFolders)
        {
            if (new DirectoryInfo(folder).LinkTarget is { } target)
            {
                argv.AddRange(["--symlink", target, folder]);
            }
            else if (Directory.Exists(folder))
            {
                argv.AddRange(["--ro-bind", folder, folder]);
            }
        }

        argv.AddRange(["--ro-bind-try", "/etc/ld.so.cache", "/etc/ld.so.cache", "--symlink", "usr/bin", "/bin"]);
        foreach (var tool in tools.Append("sh").Distinct(StringComparer.Ordinal))
        {
            var file = HostFile(tool) ?? throw new InvalidOperationException($"no {tool} on this machine: ask UnavailableAsync first");
            argv.AddRange(["--ro-bind", file, "/usr/bin/" + tool]);
        }

        argv.AddRange(["--dev", "/dev", "--bind", owned, owned, "--remount-ro", "/", "--chdir", workingDirectory, "--", "/bin/sh", "-c", command]);

        using var child = HostProcess.StartFile("/bin/sh", argv, new Dictionary<string, string>());
        using var end = HostProcess.KillOnDispose(child);
        var stdout = KeepUpToTheCapAsync(child.StandardOutput);
        var stderr = KeepUpToTheCapAsync(child.StandardError);
        try
        {
            await child.StandardInput.WriteAsync(stdin.AsMemory(), cancel);
            child.StandardInput.Close();
        }
        catch (IOException)
        {
            // A command that ended without reading its input: what it came to is still the answer.
        }

        var exited = await HostProcess.ExitsWithinAsync(child, bound, cancel);
        if (!exited)
        {
            child.Kill(entireProcessTree: true);
        }

        var streams = Task.WhenAll(stdout, stderr);
        if (await Task.WhenAny(streams, Task.Delay(DrainBound, cancel)) != streams)
        {
            throw new TimeoutException($"the streams of the boxed command were still open {DrainBound.TotalSeconds:0} s after it {(exited ? "exited" : "was killed")}");
        }

        var (output, outputCut) = await stdout;
        var (errors, errorsCut) = await stderr;
        return new Ran(exited ? child.ExitCode : -1, output, errors, !exited, outputCut || errorsCut);
    }

    /// <summary>Reads a stream to its end and keeps its first <see cref="OutputCap"/> characters; says whether there were more.</summary>
    private static async Task<(string Text, bool Cut)> KeepUpToTheCapAsync(StreamReader reader)
    {
        var kept = new StringBuilder();
        var buffer = new char[4096];
        var cut = false;
        int read;
        // No cancellation: the stream ends when the process tree does, and the caller bounds that.
        while ((read = await reader.ReadAsync(buffer.AsMemory(), CancellationToken.None)) > 0)
        {
            var room = OutputCap - kept.Length;
            cut |= read > room;
            kept.Append(buffer, 0, Math.Min(read, room));
        }

        return (kept.ToString(), cut);
    }

    /// <summary>The <c>bwrap</c> on this process's PATH, or <c>null</c>.</summary>
    private static string? Launcher() =>
        (Environment.GetEnvironmentVariable("PATH") ?? string.Empty)
            .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries)
            .Select(folder => Path.Combine(folder, "bwrap"))
            .FirstOrDefault(File.Exists);

    /// <summary>The real file behind a tool's name on this machine (links followed: a link bound into the box would point at nothing), or <c>null</c>.</summary>
    private static string? HostFile(string tool) =>
        ToolFolders.Select(folder => Path.Combine(folder, tool)).FirstOrDefault(File.Exists) is { } found
            ? File.ResolveLinkTarget(found, returnFinalTarget: true)?.FullName ?? found
            : null;
}
