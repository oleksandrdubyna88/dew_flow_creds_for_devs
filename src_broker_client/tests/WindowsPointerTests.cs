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

    public static TheoryData<string> Secrets => new()
    {
        "hunter2-not-a-path",
        "/mnt/c/Users/someone/secret-folder/creds.exe",
        @"C:\Users\someone\secret-folder\creds.exe",
    };

    // ---- T5 ----

    private static Func<string, string?> Env(string? xdg, string? home) => name => name switch
    {
        "XDG_CONFIG_HOME" => xdg,
        "HOME" => home,
        _ => throw new InvalidOperationException($"the pointer's path reads {name}, which it has no business reading"),
    };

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
}
