using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Text;

namespace CredsCli;

/// <summary>What a path holds.</summary>
internal enum PathHolds
{
    /// <summary>No entry, or one this process may not ask about: either way nothing it may remove.</summary>
    Nothing,

    /// <summary>A unix socket, by the entry itself and not by anything it points to.</summary>
    Socket,

    /// <summary>A regular file, a directory, a FIFO, a device, a symbolic link.</summary>
    SomethingElse,
}

/// <summary>
/// The one question .NET does not answer: is the entry at this path a socket? Asked without following a symbolic
/// link, so the answer is about the thing an unlink would remove.
/// </summary>
/// <remarks>
/// <para>Calls into libc, as <c>WindowsPointerFiles</c> makes them: <c>File.Exists</c> and <c>File.GetAttributes</c>
/// read a socket and a regular file alike. Linux is asked with <c>statx</c>, whose buffer has one layout on x64 and
/// arm64; macOS with <c>lstat</c>, whose 64-bit-inode form is <c>lstat$INODE64</c> on x64 and plain <c>lstat</c> on
/// arm64.</para>
/// <para>Never called on Windows: the relay refuses it first.</para>
/// </remarks>
internal static class PathEntry
{
    /// <summary><c>AT_FDCWD</c>: the name is read as an ordinary path.</summary>
    private const int CurrentDirectory = -100;

    /// <summary><c>AT_SYMLINK_NOFOLLOW</c>: the link itself.</summary>
    private const int NoFollow = 0x100;

    /// <summary><c>STATX_TYPE</c>: ask for the file's kind.</summary>
    private const uint KindRequested = 0x1;

    /// <summary>Room for <c>struct statx</c> (256 bytes) and for macOS's <c>struct stat</c> (144).</summary>
    private const int BufferSize = 256;

    /// <summary><c>stx_mode</c> in <c>struct statx</c>.</summary>
    private const int LinuxModeOffset = 28;

    /// <summary><c>st_mode</c> in macOS's <c>struct stat</c>.</summary>
    private const int MacModeOffset = 4;

    private const int KindMask = 0xF000;
    private const int SocketKind = 0xC000;

    /// <summary>What the entry at <paramref name="path"/> is.</summary>
    public static PathHolds At(string path)
    {
        var name = Encoding.UTF8.GetBytes(path + '\0');
        var buffer = new byte[BufferSize];
        if (Stat(name, buffer) != 0)
        {
            return PathHolds.Nothing;
        }
        var offset = OperatingSystem.IsMacOS() ? MacModeOffset : LinuxModeOffset;
        var mode = BinaryPrimitives.ReadUInt16LittleEndian(buffer.AsSpan(offset));
        return (mode & KindMask) == SocketKind ? PathHolds.Socket : PathHolds.SomethingElse;
    }

    private static int Stat(byte[] name, byte[] buffer)
    {
        if (!OperatingSystem.IsMacOS())
        {
            return Statx(CurrentDirectory, name, NoFollow, KindRequested, buffer);
        }
        return RuntimeInformation.ProcessArchitecture == Architecture.X64
            ? LstatX64(name, buffer)
            : LstatArm64(name, buffer);
    }

    [DllImport("libc", EntryPoint = "statx")]
    private static extern int Statx(int directory, byte[] path, int flags, uint mask, [In, Out] byte[] buffer);

    [DllImport("libc", EntryPoint = "lstat$INODE64")]
    private static extern int LstatX64(byte[] path, [In, Out] byte[] buffer);

    [DllImport("libc", EntryPoint = "lstat")]
    private static extern int LstatArm64(byte[] path, [In, Out] byte[] buffer);
}
