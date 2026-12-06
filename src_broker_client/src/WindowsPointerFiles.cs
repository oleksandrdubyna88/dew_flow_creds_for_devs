using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Text;

namespace CredsBroker;

/// <summary>The pointer rung's real readers: the pointer file itself, and the file it names.</summary>
/// <remarks>
/// <para><b>Why these are calls into libc and not <c>File</c>.</b> Two answers are needed that .NET does not give.
/// (1) <i>Never a hang, and only a regular file.</i> A plain open of a FIFO with no writer waits for ever, and a
/// <c>creds</c> that hangs is worse than one that fails. So the pointer is opened with <c>O_NONBLOCK</c>, and then
/// the OPEN DESCRIPTOR is asked what it is — never the path, so a file swapped between a check and the open cannot
/// pass. (2) <i>May THIS process execute it.</i> An execute bit for somebody is not that: the owner's bits decide
/// for the owner. <c>access(2)</c> with <c>X_OK</c> is the kernel's own answer — about permission bits only, so
/// it is asked after the target's KIND: a FIFO or a device with an execute bit is not a program.</para>
/// <para><b>Linux, x64 and arm64.</b> The rung is read inside WSL. The flag values below are Linux's generic ones,
/// which both processors the release builds for use; anywhere else there is no rung (<see cref="Supported"/>).
/// <c>statx</c> is used for the descriptor's kind because its buffer has ONE layout on every processor, where
/// <c>struct stat</c> has one per processor.</para>
/// <para><c>DllImport</c> rather than <c>LibraryImport</c>, as <c>AgentRelay</c> does: the source-generated form
/// needs <c>AllowUnsafeBlocks</c> for the whole project. Every argument here is an integer or a pinned byte array.</para>
/// </remarks>
public static class WindowsPointerFiles
{
    private const int OpenReadOnly = 0;
    private const int OpenNonBlocking = 0x800;
    private const int OpenCloseOnExec = 0x80000;

    private const int NoSuchFileOrDirectory = 2;
    private const int Interrupted = 4;
    private const int NotADirectory = 20;

    private const int ExecuteAccess = 1;

    /// <summary><c>AT_EMPTY_PATH</c>: the descriptor itself, not a name below it.</summary>
    private const int EmptyPath = 0x1000;

    /// <summary><c>AT_FDCWD</c>: a name is read as an ordinary path (a pointer's target is always absolute).</summary>
    private const int CurrentDirectory = -100;

    /// <summary><c>STATX_TYPE</c>: ask for, and check that the kernel answered, the file's kind.</summary>
    private const uint KindRequested = 0x1;

    /// <summary><c>struct statx</c>: 256 bytes; <c>stx_mask</c> at 0, <c>stx_mode</c> (16 bits) at 28.</summary>
    private const int StatxSize = 256;
    private const int StatxMaskOffset = 0;
    private const int StatxModeOffset = 28;

    private const int KindMask = 0xF000;
    private const int RegularFile = 0x8000;

    /// <summary>Whether this machine has a pointer rung at all: Linux on a processor whose flag values are the ones above.</summary>
    public static bool Supported =>
        OperatingSystem.IsLinux() && RuntimeInformation.ProcessArchitecture is Architecture.X64 or Architecture.Arm64;

    /// <summary>
    /// Reads the pointer file at <paramref name="path"/>: absent when there is none, its text when it is a regular
    /// file of at most <see cref="WindowsPointer.MaxBytes"/> bytes, and otherwise the reason it cannot serve.
    /// </summary>
    public static PointerRead Read(string path)
    {
        if (!Supported)
        {
            return new PointerRead.Absent();
        }

        int descriptor;
        try
        {
            descriptor = Open(NullTerminated(path), OpenReadOnly | OpenNonBlocking | OpenCloseOnExec, 0);
        }
        catch (Exception e) when (e is DllNotFoundException or EntryPointNotFoundException)
        {
            return new PointerRead.Unusable($"this system cannot open it the safe way ({e.GetType().Name})");
        }

        if (descriptor < 0)
        {
            var error = Marshal.GetLastPInvokeError();
            return error is NoSuchFileOrDirectory or NotADirectory
                ? new PointerRead.Absent()
                : new PointerRead.Unusable($"it could not be opened ({Marshal.GetPInvokeErrorMessage(error)})");
        }

        try
        {
            return IsRegularFile(descriptor) is { } refusal ? new PointerRead.Unusable(refusal) : ReadCapped(descriptor);
        }
        finally
        {
            _ = Close(descriptor);
        }
    }

    /// <summary><c>null</c> when the open descriptor is a regular file; otherwise why it is not read.</summary>
    private static string? IsRegularFile(int descriptor)
    {
        var buffer = new byte[StatxSize];
        int answered;
        try
        {
            answered = Statx(descriptor, NullTerminated(string.Empty), EmptyPath, KindRequested, buffer);
        }
        catch (EntryPointNotFoundException)
        {
            // A C library older than statx (glibc before 2.28). Not read rather than read unchecked.
            return "this system cannot say what kind of file it is (no statx)";
        }

        if (answered != 0)
        {
            return $"what kind of file it is could not be read ({Marshal.GetPInvokeErrorMessage(Marshal.GetLastPInvokeError())})";
        }

        return HoldsARegularFile(buffer) ? null : "it is not a regular file";
    }

    /// <summary>Whether a filled <c>struct statx</c> answered the kind, and the kind is a regular file.</summary>
    private static bool HoldsARegularFile(byte[] statx)
    {
        var kindAnswered = (BinaryPrimitives.ReadUInt32LittleEndian(statx.AsSpan(StatxMaskOffset)) & KindRequested) != 0;
        var mode = BinaryPrimitives.ReadUInt16LittleEndian(statx.AsSpan(StatxModeOffset));
        return kindAnswered && (mode & KindMask) == RegularFile;
    }

    /// <summary>The descriptor's bytes as text, or the reason: one byte past the cap and it is not a pointer.</summary>
    private static PointerRead ReadCapped(int descriptor)
    {
        var buffer = new byte[WindowsPointer.MaxBytes + 1];
        var total = 0;
        while (total < buffer.Length)
        {
            var read = ReadInto(descriptor, buffer.AsSpan(total), out var error);
            if (read == 0)
            {
                break;
            }

            if (read > 0)
            {
                total += read;
            }
            else if (error != Interrupted)
            {
                return new PointerRead.Unusable($"it could not be read ({Marshal.GetPInvokeErrorMessage(error)})");
            }
        }

        return total > WindowsPointer.MaxBytes
            ? new PointerRead.Unusable(WindowsPointer.TooLong)
            : new PointerRead.Content(Encoding.UTF8.GetString(buffer, 0, total));
    }

    /// <summary>One <c>read(2)</c> filling the start of <paramref name="destination"/>: the count, 0 at the end, or -1 and the error.</summary>
    private static int ReadInto(int descriptor, Span<byte> destination, out int error)
    {
        var chunk = new byte[destination.Length];
        var read = (int)ReadBytes(descriptor, chunk, chunk.Length);
        error = read < 0 ? Marshal.GetLastPInvokeError() : 0;
        if (read > 0)
        {
            chunk.AsSpan(0, read).CopyTo(destination);
        }

        return read;
    }

    /// <summary>
    /// What the thing at <paramref name="path"/> is to this process: a regular file it may execute, a regular file
    /// it may not, something that is not a regular file (a directory, a FIFO, a device, a socket), or nothing
    /// (no such name, a dangling link). Links are followed, as the launch would follow them.
    /// </summary>
    /// <remarks>
    /// The kind is asked first, because <c>access(X_OK)</c> answers only about permission bits: a directory's search
    /// bits and a FIFO's or a device's execute bits all read as "may execute". Both questions go by the NAME, as the
    /// launch does, so a file swapped after them is not ruled out here — the launch of what is then there fails or
    /// runs by the kernel's own rules. This check chooses the binary and words the note; it is not a boundary.
    /// </remarks>
    public static PointerTarget Inspect(string path)
    {
        if (!Supported)
        {
            return PointerTarget.Missing;
        }

        var name = NullTerminated(path);
        try
        {
            var buffer = new byte[StatxSize];
            if (Statx(CurrentDirectory, name, 0, KindRequested, buffer) != 0)
            {
                return WhenTheNameCannotBeReached(Marshal.GetLastPInvokeError());
            }

            if (!HoldsARegularFile(buffer))
            {
                return PointerTarget.NotAFile;
            }

            return Access(name, ExecuteAccess) == 0 ? PointerTarget.Runnable : WhenTheNameCannotBeReached(Marshal.GetLastPInvokeError());
        }
        catch (Exception e) when (e is DllNotFoundException or EntryPointNotFoundException)
        {
            // No libc by that name, or one older than statx: not started rather than started unchecked.
            return PointerTarget.NotExecutable;
        }
    }

    /// <summary>Nothing by that name is "missing"; any other refusal (a folder on the way this process may not search) is "may not execute".</summary>
    private static PointerTarget WhenTheNameCannotBeReached(int error) =>
        error is NoSuchFileOrDirectory or NotADirectory ? PointerTarget.Missing : PointerTarget.NotExecutable;

    /// <summary>The path as libc reads it: UTF-8, ended by a zero byte.</summary>
    private static byte[] NullTerminated(string path)
    {
        var bytes = new byte[Encoding.UTF8.GetByteCount(path) + 1];
        Encoding.UTF8.GetBytes(path, bytes);
        return bytes;
    }

    [DllImport("libc", EntryPoint = "open", SetLastError = true)]
    private static extern int Open(byte[] path, int flags, int mode);

    [DllImport("libc", EntryPoint = "statx", SetLastError = true)]
    private static extern int Statx(int directory, byte[] path, int flags, uint mask, [In, Out] byte[] buffer);

    [DllImport("libc", EntryPoint = "read", SetLastError = true)]
    private static extern nint ReadBytes(int descriptor, [In, Out] byte[] buffer, nint count);

    [DllImport("libc", EntryPoint = "close")]
    private static extern int Close(int descriptor);

    [DllImport("libc", EntryPoint = "access", SetLastError = true)]
    private static extern int Access(byte[] path, int mode);
}
