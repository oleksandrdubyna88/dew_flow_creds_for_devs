using CredsBroker;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;
using Xunit;

namespace CredsCli.Tests;

/// <summary>
/// <c>creds config</c> inside WSL meets ONE Windows binary: the one whose help it probed is the one it feeds the key
/// (todo/PLAN_creds_cli_reachable_from_every_caller_E1.md §4 and T10; F8 of the parent).
/// </summary>
/// <remarks>
/// With a pointer file behind the resolution, two resolutions could probe a new binary and feed an old one — and an
/// old one reads <c>-</c> as the NAME of a key. Real children (two shell scripts in an owned folder) stand in for the
/// Windows half, so what is asserted is which file was started, not which string was computed.
/// </remarks>
[System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
public sealed class ConfigRelayOneBinaryTests : IDisposable
{
    private const string Posix = "the stand-ins for the Windows half are POSIX shell scripts";

    private const UnixFileMode Executable =
        UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute | UnixFileMode.GroupRead | UnixFileMode.GroupExecute
            | UnixFileMode.OtherRead | UnixFileMode.OtherExecute;

    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    /// <summary>A stand-in that answers <c>--help</c> with exit 0 and otherwise swallows its stdin and leaves with <paramref name="exit"/>.</summary>
    private static string Half(string folder, string name, int exit)
    {
        var path = Path.Combine(folder, name);
        File.WriteAllText(path, $"#!/bin/sh\n[ \"$1\" = \"--help\" ] && exit 0\ncat > /dev/null\nexit {exit}\n");
        File.SetUnixFileMode(path, Executable);
        return path;
    }

    [Fact]
    public async Task The_binary_that_answered_the_probe_is_the_binary_that_is_fed_the_key()
    {
        Assert.SkipWhen(OperatingSystem.IsWindows(), Posix);
        var folder = _owned.Dir("cfg1");
        var first = Half(folder, "creds-first", exit: 7);
        var later = Half(folder, "creds-later", exit: 9);
        var reads = 0;
        // A pointer rewritten between the probe and the launch: the first read names one binary, every later read another.
        var bridge = new WindowsBridge("creds.exe", "CREDS_TEST_UNSET_" + Guid.NewGuid().ToString("N"))
        {
            Pointer = new WindowsPointerRung(
                () => "/cfg/creds/windows-binary",
                _ => new PointerRead.Content((Interlocked.Increment(ref reads) == 1 ? first : later) + "\n"),
                _ => PointerTarget.Runnable),
            Note = _ => { },
        };
        var seams = ConfigRelaySeams.Over(bridge, _ => { });

        var help = await seams.ProbeHelp();
        var exit = seams.Launch(ConfigRelay.WindowsArguments, "a-key\n");

        help.Should().NotBeNull("the stand-in answers --help");
        exit.Should().Be(7, "the key goes to the binary whose help was probed, not to whatever the pointer names a moment later");
        reads.Should().Be(1, "one `creds config` is one resolution");
    }
}
