using CredsBroker;
using FluentAssertions;

namespace CredsBroker.Tests;

/// <summary>
/// The pointer rung, as rules: which Windows binary a launch runs, and what is said when a pointer is there and
/// cannot serve (todo/PLAN_creds_cli_reachable_from_every_caller_E1.md §4, T1–T6 and T8).
/// </summary>
/// <remarks>
/// Pure: the readers are injected and no path here is ever opened, so these run the same on Linux, macOS and Windows.
/// </remarks>
public class WindowsPointerTests
{
    private const string Pointer = "/cfg/creds/windows-binary";
    private const string Target = "/mnt/c/Users/someone/creds.exe";
    private const string Default = "creds.exe";

    private static Func<string, PointerRead> Holding(string text) => _ => new PointerRead.Content(text);

    private static Func<string, PointerTarget> All(PointerTarget answer) => _ => answer;

    private static Func<string, PointerRead> NeverRead(List<string> reads) => path =>
    {
        reads.Add(path);
        return new PointerRead.Absent();
    };

    // ---- T1 ----

    [Fact]
    public void A_set_override_wins_and_the_pointer_is_not_read()
    {
        var reads = new List<string>();

        var resolved = WindowsBridge.Resolve("/mnt/c/tools/creds.exe", Default, Pointer, NeverRead(reads), All(PointerTarget.Runnable));

        resolved.Binary.Should().Be("/mnt/c/tools/creds.exe");
        resolved.Note.Should().BeNull();
        reads.Should().BeEmpty("while the override is set the pointer is not read: a broken pointer must not speak over a deliberate choice");
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    public void An_unset_or_empty_override_falls_through_to_the_pointer(string? overrideValue)
    {
        var resolved = WindowsBridge.Resolve(overrideValue, Default, Pointer, Holding(Target + "\n"), All(PointerTarget.Runnable));

        resolved.Binary.Should().Be(Target);
        resolved.Note.Should().BeNull();
    }

    // ---- T2 ----

    [Theory]
    [InlineData(Target)]
    [InlineData(Target + "\n")]
    [InlineData(Target + "\r\n")]
    [InlineData("  " + Target + " \t\r\n")]
    [InlineData(Target + "\nsomething nobody reads\n")]
    [InlineData(Target + "\r\n/another/path\r\n")]
    public void A_pointer_holding_a_runnable_absolute_path_is_used_and_only_its_first_line_counts(string text)
    {
        var inspected = new List<string>();

        var resolved = WindowsBridge.Resolve(null, Default, Pointer, Holding(text), path =>
        {
            inspected.Add(path);
            return PointerTarget.Runnable;
        });

        resolved.Binary.Should().Be(Target);
        resolved.Note.Should().BeNull("a pointer that serves says nothing");
        inspected.Should().Equal(Target);
    }

    [Fact]
    public void A_path_with_spaces_inside_is_kept_whole()
    {
        const string spaced = "/mnt/c/Program Files/a tool/creds.exe";

        var resolved = WindowsBridge.Resolve(null, Default, Pointer, Holding(spaced + "\n"), All(PointerTarget.Runnable));

        resolved.Binary.Should().Be(spaced);
    }

    // ---- T3 ----

    [Fact]
    public void An_absent_pointer_falls_through_to_the_bare_name_with_no_note()
    {
        var resolved = WindowsBridge.Resolve(null, Default, Pointer, _ => new PointerRead.Absent(), All(PointerTarget.Runnable));

        resolved.Binary.Should().Be(Default);
        resolved.Note.Should().BeNull("no pointer is the state of everyone who never wrote one");
    }

    // ---- T4 ----

    public static TheoryData<string, string> BrokenContents => new()
    {
        { "", "empty" },
        { "\n", "empty" },
        { "   \r\n", "empty" },
        { "\n" + Target + "\n", "empty" },
        { "creds.exe\n", "absolute" },
        { "./creds.exe\n", "absolute" },
        { "tools/creds.exe\n", "absolute" },
        { @"C:\Users\someone\creds.exe" + "\n", "absolute" },
        { "~/creds.exe\n", "absolute" },
        { "/" + new string('a', WindowsPointer.MaxBytes) + "\n", "longer" },
        { "/mnt/c/creds\0.exe\n", "character" },
    };

    [Theory]
    [MemberData(nameof(BrokenContents))]
    public void A_pointer_that_holds_no_absolute_path_is_ignored_with_one_note(string text, string reasonWord)
    {
        var inspected = new List<string>();

        var resolved = WindowsBridge.Resolve(null, Default, Pointer, Holding(text), path =>
        {
            inspected.Add(path);
            return PointerTarget.Runnable;
        });

        resolved.Binary.Should().Be(Default, "resolution falls through to the bare name");
        resolved.Note.Should().NotBeNull().And.Contain(Pointer, "the note names the pointer file").And.Contain(reasonWord);
        inspected.Should().BeEmpty("a path that is not absolute is never asked about: it would be read against the caller's working directory");
    }

    [Fact]
    public void An_unreadable_pointer_is_ignored_with_a_note_that_carries_the_readers_reason()
    {
        var resolved = WindowsBridge.Resolve(null, Default, Pointer, _ => new PointerRead.Unusable("it could not be opened (Permission denied)"), All(PointerTarget.Runnable));

        resolved.Binary.Should().Be(Default);
        resolved.Note.Should().Contain(Pointer).And.Contain("it could not be opened (Permission denied)");
    }

    [Theory]
    [InlineData(PointerTarget.Missing, "no existing file")]
    [InlineData(PointerTarget.NotExecutable, "may not execute")]
    [InlineData(PointerTarget.NotAFile, "not a regular file")]
    public void A_pointer_whose_target_cannot_run_is_ignored_with_a_note(PointerTarget target, string reason)
    {
        var resolved = WindowsBridge.Resolve(null, Default, Pointer, Holding(Target + "\n"), All(target));

        resolved.Binary.Should().Be(Default);
        resolved.Note.Should().Contain(Pointer).And.Contain(reason);
    }

    public static TheoryData<string> Secrets => new()
    {
        "hunter2-not-a-path",
        "/mnt/c/Users/someone/secret-folder/creds.exe",
        @"C:\Users\someone\secret-folder\creds.exe",
    };

    [Theory]
    [MemberData(nameof(Secrets))]
    public void The_note_never_prints_what_the_file_holds(string content)
    {
        // An unreadable or mistaken file can hold anything — a key pasted into the wrong file, a path that names a
        // person. The note says where the file is and why it does not serve; what is IN it stays in it.
        var resolved = WindowsBridge.Resolve(null, Default, Pointer, Holding(content + "\n"), All(PointerTarget.Missing));

        resolved.Note.Should().NotBeNull();
        resolved.Note.Should().NotContain("hunter2").And.NotContain("secret-folder");
    }

    [Fact]
    public void The_note_says_what_the_file_must_hold()
    {
        var resolved = WindowsBridge.Resolve(null, Default, Pointer, Holding("creds.exe\n"), All(PointerTarget.Runnable));

        resolved.Note.Should().Contain("one line").And.Contain("absolute path").And.Contain(Default).And.Contain("wslpath -u");
        resolved.Note.Should().Contain("ignored", "the person must know the file changed nothing");
    }

    // ---- T5 ----

    private static Func<string, string?> Env(string? xdg, string? home) => name => name switch
    {
        "XDG_CONFIG_HOME" => xdg,
        "HOME" => home,
        _ => throw new InvalidOperationException($"the pointer's path reads {name}, which it has no business reading"),
    };

    [Fact]
    public void The_pointer_is_below_an_absolute_xdg_config_home()
    {
        WindowsPointer.PointerPath(Env("/xdg/cfg", "/home/someone")).Should().Be("/xdg/cfg/creds/windows-binary");
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("relative/cfg")]
    [InlineData("./cfg")]
    [InlineData("~/.config")]
    public void An_unset_empty_or_relative_xdg_config_home_falls_back_to_home(string? xdg)
    {
        // The XDG specification: a relative path in XDG_CONFIG_HOME is invalid and is ignored.
        WindowsPointer.PointerPath(Env(xdg, "/home/someone")).Should().Be("/home/someone/.config/creds/windows-binary");
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("home/someone")]
    public void Without_an_absolute_home_either_there_is_no_pointer(string? home)
    {
        WindowsPointer.PointerPath(Env("relative", home)).Should().BeNull();
    }

    [Theory]
    [InlineData("/xdg/cfg/", "/xdg/cfg/creds/windows-binary")]
    [InlineData("/", "/creds/windows-binary")]
    public void A_trailing_separator_on_the_config_home_does_not_double(string xdg, string expected)
    {
        WindowsPointer.PointerPath(Env(xdg, null)).Should().Be(expected);
    }

    [Fact]
    public void The_marker_is_the_tail_of_the_pointers_path()
    {
        WindowsPointer.PointerPath(Env("/xdg/cfg", null)).Should().EndWith("/" + WindowsPointer.Marker);
    }

    // ---- T6 ----

    [Fact]
    public void Without_a_pointer_path_the_reader_is_never_called()
    {
        var reads = new List<string>();

        var resolved = WindowsBridge.Resolve(null, "creds-mcp.exe", null, NeverRead(reads), All(PointerTarget.Runnable));

        resolved.Binary.Should().Be("creds-mcp.exe");
        resolved.Note.Should().BeNull();
        reads.Should().BeEmpty();
    }

    [Fact]
    public void The_cli_has_a_pointer_and_the_mcp_server_has_none()
    {
        // Per binary, for the reason each has its own override variable: pointing `creds` somewhere must not send an
        // MCP client's JSON-RPC to the same file.
        WslInterop.Creds.Pointer.Should().BeSameAs(WindowsPointerRung.ForThisMachine);
        WslInterop.CredsMcp.Pointer.Should().BeNull();
    }

    // ---- the instance: the rung and the note reach a real resolution ----

    private static WindowsBridge BridgeOver(Func<string, PointerRead> read, Func<string, PointerTarget> inspect, List<string> notes) =>
        new("creds.exe", "CREDS_TEST_UNSET_" + Guid.NewGuid().ToString("N"))
        {
            Pointer = new WindowsPointerRung(() => Pointer, read, inspect),
            Note = notes.Add,
        };

    [Fact]
    public void A_bridge_runs_what_its_pointer_names()
    {
        var notes = new List<string>();

        BridgeOver(Holding(Target + "\n"), All(PointerTarget.Runnable), notes).WindowsBinary().Should().Be(Target);

        notes.Should().BeEmpty();
    }

    [Fact]
    public void A_bridge_hands_the_note_of_an_ignored_pointer_to_its_sink_and_runs_the_bare_name()
    {
        var notes = new List<string>();

        BridgeOver(Holding("creds.exe\n"), All(PointerTarget.Runnable), notes).WindowsBinary().Should().Be("creds.exe");

        notes.Should().ContainSingle().Which.Should().Contain(Pointer);
    }

    // ---- T9: one resolution per launch (F8) ----

    /// <summary>A bridge whose pointer names a DIFFERENT binary at every read, and counts the reads: a pointer rewritten mid-launch.</summary>
    private static WindowsBridge ChangingAtEveryRead(List<string> reads) =>
        new("creds.exe", "CREDS_TEST_UNSET_" + Guid.NewGuid().ToString("N"))
        {
            Pointer = new WindowsPointerRung(
                () => Pointer,
                path =>
                {
                    reads.Add(path);
                    return new PointerRead.Content($"/win/creds-{reads.Count}.exe\n");
                },
                All(PointerTarget.Runnable)),
            Note = _ => { },
        };

    [Fact]
    public void A_piped_launch_resolves_once_and_checks_wraps_and_names_that_one_binary()
    {
        // The guard check, the start and the "could not start" sentence each used to read for themselves. With a file
        // behind the read, a launch could check one binary, start a second and name a third.
        var reads = new List<string>();
        var asked = new List<string>();

        var (start, guarded, binary) = ChangingAtEveryRead(reads).PipedLaunch(["relay-pipe"], "/usr/bin/setpriv", pathVar: null, exists: path =>
        {
            asked.Add(path);
            return true;
        });

        reads.Should().HaveCount(1, "one launch is one resolution");
        asked.Should().Equal("/win/creds-1.exe");
        guarded.Should().BeTrue();
        start.FileName.Should().Be("/usr/bin/setpriv");
        start.ArgumentList.Should().Equal("--pdeathsig", "KILL", "--", "/win/creds-1.exe", "relay-pipe");
        binary.Should().Be("/win/creds-1.exe", "the sentence for a launch that failed names the binary that launch tried");
    }

    [Fact]
    public void A_bridge_resolved_once_runs_that_binary_at_every_launch_and_never_reads_again()
    {
        var reads = new List<string>();

        var kept = ChangingAtEveryRead(reads).ResolvedOnce();

        kept.WindowsBinary().Should().Be("/win/creds-1.exe");
        kept.WindowsBinary().Should().Be("/win/creds-1.exe");
        kept.PipedLaunch(["relay-pipe"], armer: null, pathVar: null, exists: _ => true).Binary.Should().Be("/win/creds-1.exe");
        reads.Should().HaveCount(1);
    }

    [Fact]
    public void An_ordinary_bridge_reads_again_at_its_next_launch()
    {
        // Not cached across launches: a pointer written or repaired while `creds relay` runs is seen by its next connection.
        var reads = new List<string>();
        var bridge = ChangingAtEveryRead(reads);

        bridge.PipedLaunch(["relay-pipe"], armer: null, pathVar: null, exists: _ => true).Binary.Should().Be("/win/creds-1.exe");
        bridge.PipedLaunch(["relay-pipe"], armer: null, pathVar: null, exists: _ => true).Binary.Should().Be("/win/creds-2.exe");
    }

    // ---- T8 ----

    [Fact]
    public void The_same_note_is_written_once_and_a_different_one_is_written_too()
    {
        var written = new List<string>();
        var once = new OnceNotes(written.Add);

        once.Write("the pointer file is ignored: it is empty");
        once.Write("the pointer file is ignored: it is empty");
        once.Write("the pointer file is ignored: it names no existing file");
        once.Write("the pointer file is ignored: it is empty");

        written.Should().Equal(
            "the pointer file is ignored: it is empty",
            "the pointer file is ignored: it names no existing file");
    }
}
