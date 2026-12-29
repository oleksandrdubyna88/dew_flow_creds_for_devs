using CredsForDevs.Tests.Leftovers;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// The key file: two accepted forms, and the refusals that tell them apart.
/// </summary>
/// <remarks>
/// Two forms because two different things hand a key over — a person from paper, a script from a
/// secret manager — and both have to open the same archive. What must never happen is the parser
/// GUESSING: the printable form folds <c>O</c> to <c>0</c> and <c>I</c>/<c>L</c> to <c>1</c>, which is
/// right for Crockford Base32 and would silently corrupt base64.
/// </remarks>
public class BackupKeyFileTests : IDisposable
{
    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    [Fact]
    public void ThePrintableFormAndTheBase64FormOfOneKeyReadAsTheSameBytes()
    {
        var minted = BackupKey.Mint();

        var fromWords = BackupKeyFile.Read(FileOf(minted.Formatted));
        var fromBase64 = BackupKeyFile.Read(FileOf(Convert.ToBase64String(minted.Key)));

        fromWords.Should().Equal(minted.Key);
        fromBase64.Should().Equal(minted.Key, "the same key, handed over the other way");
    }

    private string FileOf(string content)
    {
        var path = Path.Combine(TempDir(), "key.txt");
        File.WriteAllText(path, content);
        return path;
    }

    private string TempDir() => _owned.Dir("key-file");
}
