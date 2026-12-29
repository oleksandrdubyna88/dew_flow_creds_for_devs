using System.Security.Cryptography;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// Opening a backup with the server binary: the arguments, the refusals, and what is printed.
/// </summary>
/// <remarks>
/// Every refusal is asserted on its SENTENCE rather than only on its exit code. The person running
/// this is restoring a server that is gone, usually at a bad hour, and "exit 1" tells them nothing
/// about whether to go and find a different copy of the archive or a different copy of the key.
/// </remarks>
public class BackupArchiveCommandTests : IDisposable
{
    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    private static readonly DateTimeOffset Noon = DateTimeOffset.Parse("2026-09-07T12:00:00Z");

    [Fact]
    public void ItRestoresAnArchiveAndNamesWhatCameOutOfIt()
    {
        var key = NewKey();
        var archive = ArchiveOf(TreeWithTwoFiles(), key);
        var restored = NewPath();
        var (code, output, _) = Run([BackupArchiveCommand.DecryptVerb, archive, restored, KeyFile(key)]);

        code.Should().Be(0);
        output.Should().Contain("vaults/alice.json").And.Contain("Restored 2 file(s)");
        File.ReadAllText(Path.Combine(restored, "vaults", "alice.json")).Should().Be("alice");
    }

    [Fact]
    public void ItVerifiesAGoodArchiveWithoutWritingAnything()
    {
        var key = NewKey();
        var archive = ArchiveOf(TreeWithTwoFiles(), key);

        var (code, output, _) = Run([BackupArchiveCommand.VerifyVerb, archive, KeyFile(key)]);

        code.Should().Be(0);
        output.Should().Contain("every chunk authenticated").And.Contain("Nothing was written");
    }

    [Fact]
    public void ItRefusesATamperedArchiveWithASentenceAndANonZeroExit()
    {
        // A tree this small is one chunk, so the failure lands on the first — which is where a wrong
        // key lands too, and the message says both because neither can be told from the other without
        // the key. The multi-chunk case, where the position is real information, is asserted in
        // BackupArchiveTests.

        var key = NewKey();
        var archive = ArchiveOf(TreeWithTwoFiles(), key);
        var bytes = File.ReadAllBytes(archive);
        bytes[^1] ^= 0x01;
        File.WriteAllBytes(archive, bytes);

        var (code, _, error) = Run([BackupArchiveCommand.VerifyVerb, archive, KeyFile(key)]);

        code.Should().Be(1);
        error.Should().Contain("will not decrypt");
    }

    /// <summary>A clock that says one thing, so a persisted stamp can be asserted rather than guessed.</summary>
    private sealed class FrozenClock(DateTimeOffset at) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => at;
    }

    private static (int Code, string Output, string Error) Run(string[] args)
    {
        var output = new StringWriter();
        var error = new StringWriter();
        var code = BackupArchiveCommand.Run(args, new CommandOutput(output, error), TimeProvider.System);
        return (code, output.ToString(), error.ToString());
    }

    private string ArchiveOf(string sourceDir, byte[] key)
    {
        var path = NewPath();
        using var stream = File.Create(path);
        BackupArchive.Create(sourceDir, stream, key, Noon);
        return path;
    }

    private string KeyFile(byte[] key)
    {
        var path = NewPath();
        File.WriteAllText(path, Convert.ToBase64String(key));
        return path;
    }

    private string TreeWithTwoFiles()
    {
        var dir = NewPath();
        Directory.CreateDirectory(Path.Combine(dir, "vaults"));
        File.WriteAllText(Path.Combine(dir, "vaults", "alice.json"), "alice");
        File.WriteAllText(Path.Combine(dir, "vaults", "bob.json"), "bob");
        return dir;
    }

    private static byte[] NewKey() => RandomNumberGenerator.GetBytes(Key32.Bytes);

    /// <summary>A fresh path whose parent exists, so a file can be created at it straight away.</summary>
    private string NewPath() => Path.Combine(_owned.Dir("backup-cli"), "item");
}
