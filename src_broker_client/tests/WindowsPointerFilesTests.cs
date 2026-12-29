using CredsBroker;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;

namespace CredsBroker.Tests;

/// <summary>
/// The pointer rung's real readers, against real files in an owned folder
/// (todo/PLAN_creds_cli_reachable_from_every_caller_E1.md §4, T7, T7a and T7b).
/// </summary>
/// <remarks>
/// Linux only, as the rung is: what is under test is what the kernel answers about a file's kind and about this
/// process's right to execute it. Each test says why it skips elsewhere.
/// </remarks>
[System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
public sealed class WindowsPointerFilesTests : IDisposable
{
    private const string LinuxOnly = "the pointer rung exists on Linux only (it is read inside WSL)";

    private const UnixFileMode OwnerReadWrite = UnixFileMode.UserRead | UnixFileMode.UserWrite;

    private const UnixFileMode Executable =
        OwnerReadWrite | UnixFileMode.UserExecute | UnixFileMode.GroupRead | UnixFileMode.GroupExecute | UnixFileMode.OtherRead | UnixFileMode.OtherExecute;

    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();
    private string? _root;

    private string Root => _root ??= _owned.Dir("wptr");

    public void Dispose() => _owned.Dispose();

    private string FileHolding(string name, string text, UnixFileMode mode = OwnerReadWrite)
    {
        var path = Path.Combine(Root, name);
        File.WriteAllText(path, text);
        File.SetUnixFileMode(path, mode);
        return path;
    }

    // ---- the real rung, end to end over real files ----

    [Fact]
    public void A_real_pointer_to_a_real_executable_resolves_and_says_nothing()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), LinuxOnly);
        var binary = FileHolding("creds.exe", "MZ", Executable);
        var pointer = FileHolding("windows-binary", binary + "\n");

        var resolved = WindowsBridge.Resolve(null, "creds.exe", pointer, WindowsPointerFiles.Read, WindowsPointerFiles.Inspect);

        resolved.Should().Be(new WindowsBinaryResolution(binary, null));
    }
}
