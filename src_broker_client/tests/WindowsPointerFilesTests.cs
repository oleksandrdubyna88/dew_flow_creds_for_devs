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
    private const string NotAsRoot = "root may read and execute what its mode denies, so the refusal under test never happens";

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

    // ---- T7: the pointer file ----

    [Fact]
    public void A_pointer_file_is_read_as_the_text_it_holds()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), LinuxOnly);
        var pointer = FileHolding("windows-binary", "/mnt/c/Users/someone/creds.exe\n");

        WindowsPointerFiles.Read(pointer).Should().Be(new PointerRead.Content("/mnt/c/Users/someone/creds.exe\n"));
    }

    [Fact]
    public void A_missing_file_and_a_missing_directory_are_both_absent()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), LinuxOnly);

        WindowsPointerFiles.Read(Path.Combine(Root, "windows-binary")).Should().Be(new PointerRead.Absent());
        WindowsPointerFiles.Read(Path.Combine(Root, "no-such-folder", "windows-binary")).Should().Be(new PointerRead.Absent());
    }

    [Fact]
    public void A_pointer_this_process_may_not_read_is_unusable_and_says_why()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), LinuxOnly);
        Assert.SkipWhen(Environment.IsPrivilegedProcess, NotAsRoot);
        var pointer = FileHolding("windows-binary", "/mnt/c/creds.exe\n", UnixFileMode.None);

        WindowsPointerFiles.Read(pointer).Should().BeOfType<PointerRead.Unusable>()
            .Which.Reason.Should().Contain("could not be opened").And.Contain("Permission denied");
    }

    [Fact]
    public void A_file_at_the_cap_is_read_whole_and_one_byte_more_is_not_a_pointer()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), LinuxOnly);
        var atTheCap = "/" + new string('a', WindowsPointer.MaxBytes - 1);
        var fits = FileHolding("fits", atTheCap);
        var tooLong = FileHolding("too-long", atTheCap + "a");

        WindowsPointerFiles.Read(fits).Should().Be(new PointerRead.Content(atTheCap));
        WindowsPointerFiles.Read(tooLong).Should().BeOfType<PointerRead.Unusable>()
            .Which.Reason.Should().Contain("longer").And.NotContain("aaaa", "the reason never carries what the file holds");
    }

    // ---- T7a: only a regular file, and never a hang ----

    /// <summary>How long a read may take before the test calls it a hang. A refusal takes microseconds.</summary>
    private static readonly TimeSpan HangBound = TimeSpan.FromSeconds(3);

    /// <summary>Reads on another thread and answers within <see cref="HangBound"/>, or fails; a FIFO's blocked reader is let go either way.</summary>
    [System.Runtime.Versioning.SupportedOSPlatform("linux")]
    private static async Task<PointerRead> ReadWithinTheBoundAsync(string pointer, string fifo)
    {
        var cancel = TestContext.Current.CancellationToken;
        var read = Task.Run(() => WindowsPointerFiles.Read(pointer), cancel);
        try
        {
            var first = await Task.WhenAny(read, Task.Delay(HangBound, cancel));
            first.Should().BeSameAs(read, "a plain open of a FIFO with no writer waits for ever, and a creds that hangs is worse than one that fails: the pointer is opened without blocking");
            return await read;
        }
        finally
        {
            // A reader still blocked in open is let go by a writer's open, so a failing run leaves no stuck thread and the folder can be removed.
            PosixFifo.ReleaseReaders(fifo);
            await Task.WhenAny(read, Task.Delay(HangBound, CancellationToken.None));
        }
    }

    [Fact]
    public async Task A_fifo_in_the_pointers_place_is_refused_at_once_and_never_hangs()
    {
        if (!OperatingSystem.IsLinux())
        {
            Assert.Skip(LinuxOnly);
            return;
        }

        var fifo = Path.Combine(Root, "windows-binary");
        PosixFifo.Make(fifo);

        var answer = await ReadWithinTheBoundAsync(fifo, fifo);

        answer.Should().BeOfType<PointerRead.Unusable>().Which.Reason.Should().Contain("not a regular file");
    }

    [Fact]
    public async Task A_link_to_a_fifo_is_refused_the_same_way()
    {
        if (!OperatingSystem.IsLinux())
        {
            Assert.Skip(LinuxOnly);
            return;
        }

        var fifo = Path.Combine(Root, "a-fifo");
        PosixFifo.Make(fifo);
        var link = Path.Combine(Root, "windows-binary");
        File.CreateSymbolicLink(link, fifo);

        var answer = await ReadWithinTheBoundAsync(link, fifo);

        answer.Should().BeOfType<PointerRead.Unusable>().Which.Reason.Should().Contain("not a regular file", "links are followed: the kind is the target's");
    }

    [Fact]
    public void A_directory_and_a_device_in_the_pointers_place_are_refused()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), LinuxOnly);
        var folder = Path.Combine(Root, "a-folder");
        Directory.CreateDirectory(folder);
        var device = Path.Combine(Root, "a-device");
        File.CreateSymbolicLink(device, "/dev/null");

        WindowsPointerFiles.Read(folder).Should().BeOfType<PointerRead.Unusable>().Which.Reason.Should().Contain("not a regular file");
        WindowsPointerFiles.Read(device).Should().BeOfType<PointerRead.Unusable>().Which.Reason.Should().Contain("not a regular file");
    }

    // ---- T7: the file the pointer names ----

    [Fact]
    public void An_executable_file_is_runnable_and_a_link_to_one_is_too()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), LinuxOnly);
        var binary = FileHolding("creds.exe", "MZ", Executable);
        var link = Path.Combine(Root, "link.exe");
        File.CreateSymbolicLink(link, binary);

        WindowsPointerFiles.Inspect(binary).Should().Be(PointerTarget.Runnable);
        WindowsPointerFiles.Inspect(link).Should().Be(PointerTarget.Runnable, "links are followed: the target is what would run");
    }

    [Fact]
    public void A_file_with_no_execute_bit_is_not_executable()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), LinuxOnly);
        Assert.SkipWhen(Environment.IsPrivilegedProcess, NotAsRoot);
        var binary = FileHolding("creds.exe", "MZ", OwnerReadWrite | UnixFileMode.GroupRead | UnixFileMode.OtherRead);

        WindowsPointerFiles.Inspect(binary).Should().Be(PointerTarget.NotExecutable);
    }

    // ---- T7b: an execute bit for somebody is not this process's right to execute ----

    [Fact]
    public void A_file_whose_mode_denies_this_process_is_not_executable_whatever_others_may_do()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), LinuxOnly);
        Assert.SkipWhen(Environment.IsPrivilegedProcess, NotAsRoot);
        // Mode 0001, owned by this process's user: the owner's bits decide for the owner, and they say no.
        var binary = FileHolding("creds.exe", "MZ", UnixFileMode.OtherExecute);

        WindowsPointerFiles.Inspect(binary).Should().Be(
            PointerTarget.NotExecutable,
            "the kernel would refuse to start it for this process; an execute bit set for somebody else changes nothing");
    }

    [Fact]
    public void Nothing_there_and_a_dangling_link_are_missing()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), LinuxOnly);
        var dangling = Path.Combine(Root, "dangling.exe");
        File.CreateSymbolicLink(dangling, Path.Combine(Root, "gone.exe"));

        WindowsPointerFiles.Inspect(Path.Combine(Root, "gone.exe")).Should().Be(PointerTarget.Missing);
        WindowsPointerFiles.Inspect(dangling).Should().Be(PointerTarget.Missing);
    }

    // ---- T7c: an execute bit on something that is not a regular file ----

    [Fact]
    public void A_fifo_with_the_execute_bit_set_is_not_a_file_to_run_and_neither_is_a_link_to_it()
    {
        if (!OperatingSystem.IsLinux())
        {
            Assert.Skip(LinuxOnly);
            return;
        }

        // access(X_OK) answers yes for this FIFO: the bit is set and the kernel is not asked what the thing is.
        var fifo = Path.Combine(Root, "creds.exe");
        PosixFifo.Make(fifo);
        File.SetUnixFileMode(fifo, Executable);
        var link = Path.Combine(Root, "link.exe");
        File.CreateSymbolicLink(link, fifo);

        WindowsPointerFiles.Inspect(fifo).Should().Be(PointerTarget.NotAFile, "an execute bit does not make a FIFO a program");
        WindowsPointerFiles.Inspect(link).Should().Be(PointerTarget.NotAFile, "links are followed: the kind is the target's");
    }

    [Fact]
    public void A_directory_is_not_a_file_to_run()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), LinuxOnly);
        var folder = Path.Combine(Root, "folder.exe");
        Directory.CreateDirectory(folder);

        WindowsPointerFiles.Inspect(folder).Should().Be(PointerTarget.NotAFile, "a directory's search bits read as execute bits, and it is not a file");
    }

    [Fact]
    public void A_real_pointer_to_a_fifo_with_the_execute_bit_is_ignored_and_the_note_says_why()
    {
        if (!OperatingSystem.IsLinux())
        {
            Assert.Skip(LinuxOnly);
            return;
        }

        var fifo = Path.Combine(Root, "creds.exe");
        PosixFifo.Make(fifo);
        File.SetUnixFileMode(fifo, Executable);
        var pointer = FileHolding("windows-binary", fifo + "\n");

        var resolved = WindowsBridge.Resolve(null, "creds.exe", pointer, WindowsPointerFiles.Read, WindowsPointerFiles.Inspect);

        resolved.Binary.Should().Be("creds.exe", "the launch goes on to the PATH");
        resolved.Note.Should().Contain(pointer).And.Contain("not a regular file");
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
