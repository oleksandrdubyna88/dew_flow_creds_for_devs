using CredsBroker;
using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;
using Xunit;

namespace CredsCli.Tests;

/// <summary>
/// The setup command — the one line a person runs inside a distribution to write the pointer file — is RUN here, not
/// read (todo/PLAN_creds_cli_reachable_from_every_caller_E1.md, E1.3, T13 and T14).
/// </summary>
/// <remarks>
/// <para>A generated command that is only compared with a string proves the string. Each test starts <c>/bin/sh</c>
/// on the exact text the could-not-start sentence prints, with a stand-in <c>wslpath</c> first on its PATH, an owned
/// HOME and an owned working directory, and then looks at the files.</para>
/// <para>Here and not beside the reader's tests: the bounded child launcher (<c>HostProcess</c>) is linked into this
/// test project.</para>
/// </remarks>
[System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
public sealed class WindowsPointerSetupCommandTests : IDisposable
{
    private const string Posix = "the setup command is a POSIX shell line, run inside a distribution";

    /// <summary>Spaces, backslashes, a single quote, a dollar sign and angle brackets: what a Windows path can do to a shell word.</summary>
    private const string WindowsPath = @"C:\Users\<you>\It's $HOME here\Code\User\globalStorage\remsoftdev.creds-for-devs\bin\creds.exe";

    private const string OldPointer = "/mnt/c/old/creds.exe\n";

    private static readonly TimeSpan Bound = TimeSpan.FromSeconds(30);

    private const UnixFileMode Executable =
        UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute | UnixFileMode.GroupRead | UnixFileMode.GroupExecute
            | UnixFileMode.OtherRead | UnixFileMode.OtherExecute;

    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();
    private string? _root;

    private string Root => _root ??= _owned.Dir("wpsc");

    private string Home => Path.Combine(Root, "home");

    private string Xdg => Path.Combine(Root, "xdg");

    /// <summary>The working directory of the run: where a relative path would land.</summary>
    private string Work => Path.Combine(Root, "work");

    private string Wslpath => Path.Combine(Root, "bin", "wslpath");

    public void Dispose() => _owned.Dispose();

    private sealed record Ran(int Exit, string Stderr);

    /// <summary>A stand-in <c>wslpath</c>: it records its arguments beside itself, then does <paramref name="body"/>.</summary>
    private void StandIn(string body)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Wslpath)!);
        File.WriteAllText(Wslpath, "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$0.args\"\n" + body + "\n");
        File.SetUnixFileMode(Wslpath, Executable);
    }

    /// <summary>A stand-in that answers its own path: an absolute path to a file this process may execute.</summary>
    private void StandInThatAnswers() => StandIn($"printf '%s\\n' '{Wslpath}'");

    private async Task<Ran> RunTheSetupCommandAsync(string xdg, string home)
    {
        Directory.CreateDirectory(Home);
        Directory.CreateDirectory(Work);
        var cancel = TestContext.Current.CancellationToken;
        var env = new Dictionary<string, string>
        {
            ["PATH"] = $"{Path.GetDirectoryName(Wslpath)}:/usr/bin:/bin",
            ["HOME"] = home,
            [WindowsPointer.ConfigHomeVariable] = xdg,
        };
        // The command is the script; the working directory is set by one line before it and is the script's first argument.
        using var child = HostProcess.StartFile("/bin/sh", ["-c", "cd \"$1\" || exit 97\n" + WindowsPointer.SetupCommand(WindowsPath), "sh", Work], env);
        using var end = HostProcess.KillOnDispose(child);
        child.StandardInput.Close();
        var stderr = child.StandardError.ReadToEndAsync(cancel);
        _ = child.StandardOutput.ReadToEndAsync(cancel);
        (await HostProcess.ExitsWithinAsync(child, Bound, cancel)).Should().BeTrue("the setup command is a handful of file operations");
        return new Ran(child.ExitCode, await stderr);
    }

    /// <summary>Where the READER looks, for this environment: the one rule both sides must share.</summary>
    private static string ReadersPointer(string xdg, string home) =>
        WindowsPointer.PointerPath(name => name == WindowsPointer.ConfigHomeVariable ? xdg : home)
            ?? throw new InvalidOperationException("the reader has no pointer path for this environment");

    private static string[] FilesIn(string folder) =>
        Directory.Exists(folder) ? [.. Directory.EnumerateFileSystemEntries(folder).Select(Path.GetFileName).Order(StringComparer.Ordinal)!] : [];

    [Fact]
    public void The_readme_gives_the_very_line_the_code_builds_and_these_tests_run()
    {
        // The README is where a person copies the line from before any binary has printed it. A copy typed by hand
        // drifts; this is the check that it has not.
        var readme = File.ReadAllText(Path.Combine(CredsForDevs.Tests.RepositoryRoot.Path, "src_cli", "README.md"));

        readme.Should().Contain(WindowsPointer.SetupCommand(WindowsPointer.WindowsPathPlaceholder));
    }

    // ---- T13 ----

    [Fact]
    public async Task With_an_absolute_xdg_config_home_it_writes_the_file_the_reader_reads()
    {
        Assert.SkipWhen(OperatingSystem.IsWindows(), Posix);
        StandInThatAnswers();

        var ran = await RunTheSetupCommandAsync(Xdg, Home);

        ran.Exit.Should().Be(0, ran.Stderr);
        var pointer = ReadersPointer(Xdg, Home);
        File.ReadAllText(pointer).Should().Be(Wslpath + "\n");
        File.ReadAllText(Wslpath + ".args").Should().Be("-u\n" + WindowsPath + "\n", "the Windows path reaches wslpath as ONE argument, whatever it holds");
        FilesIn(Home).Should().BeEmpty("with XDG_CONFIG_HOME set, nothing is written below HOME");
        FilesIn(Work).Should().BeEmpty();
        if (OperatingSystem.IsLinux())
        {
            WindowsBridge.Resolve(null, "creds.exe", pointer, WindowsPointerFiles.Read, WindowsPointerFiles.Inspect)
                .Should().Be(new WindowsBinaryResolution(Wslpath, null), "what the command wrote is what the real reader resolves");
        }
    }

    [Theory]
    [InlineData("relative/cfg")]
    [InlineData("")]
    public async Task With_a_relative_or_empty_xdg_config_home_it_falls_back_to_home_as_the_reader_does(string xdg)
    {
        Assert.SkipWhen(OperatingSystem.IsWindows(), Posix);
        StandInThatAnswers();

        var ran = await RunTheSetupCommandAsync(xdg, Home);

        ran.Exit.Should().Be(0, ran.Stderr);
        var pointer = ReadersPointer(xdg, Home);
        pointer.Should().StartWith(Home + "/.config/");
        File.Exists(pointer).Should().BeTrue("the command and the reader compute the config home by one rule: a relative XDG_CONFIG_HOME is ignored");
        File.ReadAllText(pointer).Should().Be(Wslpath + "\n");
        FilesIn(Work).Should().BeEmpty("a relative XDG_CONFIG_HOME must not put the pointer below the working directory, where the reader never looks");
    }

    [Fact]
    public async Task With_neither_absolute_it_fails_says_why_and_writes_nothing()
    {
        Assert.SkipWhen(OperatingSystem.IsWindows(), Posix);
        StandInThatAnswers();

        var ran = await RunTheSetupCommandAsync("relative/cfg", "also/relative");

        ran.Exit.Should().NotBe(0);
        ran.Stderr.Should().Contain("absolute");
        FilesIn(Work).Should().BeEmpty();
        FilesIn(Home).Should().BeEmpty();
    }

    // ---- T14 ----

    private string AWorkingPointer()
    {
        var pointer = ReadersPointer(Xdg, Home);
        Directory.CreateDirectory(Path.GetDirectoryName(pointer)!);
        File.WriteAllText(pointer, OldPointer);
        return pointer;
    }

    [Theory]
    [InlineData("echo 'wslpath: stand-in failure' >&2; exit 1")]
    [InlineData("exit 0")]
    [InlineData("printf '%s\\n' 'creds.exe'")]
    public async Task A_wslpath_that_fails_or_answers_no_absolute_path_leaves_a_working_pointer_byte_for_byte(string standIn)
    {
        Assert.SkipWhen(OperatingSystem.IsWindows(), Posix);
        StandIn(standIn);
        var pointer = AWorkingPointer();

        var ran = await RunTheSetupCommandAsync(Xdg, Home);

        ran.Exit.Should().NotBe(0);
        File.ReadAllText(pointer).Should().Be(OldPointer, "the pointer that worked a moment ago is not emptied by a run that could not replace it");
        FilesIn(Path.GetDirectoryName(pointer)!).Should().Equal([WindowsPointer.FileName], "a failed run cleans up its temporary file");
    }

    [Fact]
    public async Task A_success_replaces_the_pointer_and_leaves_nothing_else_beside_it()
    {
        Assert.SkipWhen(OperatingSystem.IsWindows(), Posix);
        StandInThatAnswers();
        var pointer = AWorkingPointer();

        var ran = await RunTheSetupCommandAsync(Xdg, Home);

        ran.Exit.Should().Be(0, ran.Stderr);
        File.ReadAllText(pointer).Should().Be(Wslpath + "\n");
        FilesIn(Path.GetDirectoryName(pointer)!).Should().Equal([WindowsPointer.FileName]);
    }
}
