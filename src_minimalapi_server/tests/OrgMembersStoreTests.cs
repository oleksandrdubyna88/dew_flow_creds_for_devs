using System.Text.Json;
using System.Text.Json.Nodes;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// The members registry — the data-format and concurrency contract every later corporate epic reads.
///
/// <para>Driven against the store directly on a throwaway data directory, no host: what is under test
/// is what a file on disk MEANS, and the finding the plan round opened with — a record this build
/// cannot read is a refusal, never the member default.</para>
///
/// <para>Two tests rewrite a record in place with the SAME length and either keep or bump its mtime.
/// That is the weakest trace a real writer leaves, and it separates "answered from memory" from "saw
/// the change" without a test hook in the store.</para>
/// </summary>
public sealed class OrgMembersStoreTests : IDisposable
{
    private const string Anna = "anna@example.com";
    private const string Admin = "admin@example.com";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();
    private readonly string _dir;

    private readonly CapturingLogger<OrgMembersStore> _log = new();
    private readonly OrgMembersStore _store;

    public OrgMembersStoreTests()
    {
        _dir = _owned.Dir("org-members");
        _store = new OrgMembersStore(_dir, _log);
    }

    public void Dispose() => _owned.Dispose();

    private string MembersDir => Path.Combine(_dir, "org", "members");

    /// <summary>The documented layout. The first test that writes asserts the store agrees with it.</summary>
    private string RecordPath(string email) => Path.Combine(MembersDir, VaultStore.KeyFor(email) + ".json");

    private void WriteRaw(string email, string text)
    {
        Directory.CreateDirectory(MembersDir);
        var path = RecordPath(email);
        var previous = File.Exists(path) ? File.GetLastWriteTimeUtc(path) : DateTime.MinValue;
        File.WriteAllText(path, text);
        Touch(path, previous);
    }

    private void WriteRecord(string email, MemberRecord record) =>
        WriteRaw(email, JsonSerializer.Serialize(record, AppJsonContext.Default.MemberRecord));

    /// <summary>
    /// Two writes inside one clock tick share an mtime — and bumping each write's OWN mtime by two seconds
    /// gives them the same bumped value too, so a same-length rewrite was invisible to the store's stat
    /// check and the cached verdict was served (watched: <c>AHigherSchemaVersionIsUnavailable</c> red in
    /// one run of five, alone in its class). So every out-of-process write here moves the mtime past
    /// whatever the file carried BEFORE it — as the seconds between a restore and the next request would.
    /// </summary>
    private static void Touch(string path, DateTime previous)
    {
        var written = File.GetLastWriteTimeUtc(path);
        File.SetLastWriteTimeUtc(path, (written > previous ? written : previous).AddSeconds(2));
    }

    [Theory]
    [InlineData("role", "\"dev\"")]
    [InlineData("active", "false")]
    [InlineData("shareDefault", "\"none\"")]
    [InlineData("loginKeyVersion", "1")]
    [InlineData("projects", """[{"projectId":"p1","share":"project"}]""")]
    [InlineData("pendingFolderRemovals", """[{"projectId":"p1","deleteFolder":true,"at":1}]""")]
    [InlineData("updatedBy", "\"admin@example.com\"")]
    [InlineData("ofANewerBuild", "1")]
    [InlineData("schemaVersion", "99")]
    public async Task ARecordThatSaysAnythingStaysWhenTheVaultGoes(string field, string json)
    {
        // One field at a time, the others as the registration wrote them: an operator may edit the file by hand (#620).
        await _store.InsertIfAbsentAsync(Anna, Ct);
        var record = JsonNode.Parse(await File.ReadAllTextAsync(RecordPath(Anna), Ct))!.AsObject();
        record[field] = JsonNode.Parse(json);
        WriteRaw(Anna, record.ToJsonString());

        _store.RemoveIfUntouchedWhileGateHeld(Anna);

        (await File.ReadAllTextAsync(RecordPath(Anna), Ct)).Should().Be(record.ToJsonString());
    }

    [Fact]
    public async Task AnUntouchedRecordGoesWithTheVault()
    {
        await _store.InsertIfAbsentAsync(Anna, Ct);

        _store.RemoveIfUntouchedWhileGateHeld(Anna);

        File.Exists(RecordPath(Anna)).Should().BeFalse();
        _store.Find(Anna).Status.Should().Be(MemberLookup.NotRegistered);
    }

    /// <summary>Rewrite the record so that only the mtime could betray the change.</summary>
    private static void RewriteSameLength(
        string path,
        MemberRecord current,
        Func<MemberRecord, MemberRecord> change,
        bool keepMtime)
    {
        var mtime = File.GetLastWriteTimeUtc(path);
        var length = new FileInfo(path).Length;
        File.WriteAllBytes(path, JsonSerializer.SerializeToUtf8Bytes(change(current), AppJsonContext.Default.MemberRecord));
        new FileInfo(path).Length.Should().Be(length, "the change must be invisible through the length");
        File.SetLastWriteTimeUtc(path, keepMtime ? mtime : mtime.AddSeconds(2));
    }

    [Fact]
    public async Task AnAlreadyCachedRecordChangedOnDiskByAnotherWriterIsReRead()
    {
        // A restore, an operator's editor, a second instance in a rolling restart: none of them go
        // through this process, and epic 2's block check would keep admitting somebody blocked minutes
        // ago. The STAT check — not a cache miss — is what notices. Same-length rewrite again, so the
        // mtime is the only signal, which is the least a real write leaves behind.
        await _store.UpsertAsync(Anna, r => r, Admin, Ct);
        var cached = _store.Find(Anna).Record!;

        RewriteSameLength(RecordPath(Anna), cached, r => r with { LoginKeyVersion = 7 }, keepMtime: false);

        _store.Find(Anna).Record!.LoginKeyVersion.Should().Be(7, "the file changed under the cache and the stat check saw it");
    }

    // ---------------------------------------------------------------- the lock

    [Fact]
    public async Task TwoConcurrentUpsertsEditingDifferentFieldsBothSurvive()
    {
        // Atomic replacement stops a torn file, not a lost update. The sleep inside each edit widens
        // the read-modify-write window so that WITHOUT the lock both would read the same baseline and
        // the second write would win whole — the defect the per-member lock exists to prevent.
        await _store.UpsertAsync(Anna, r => r, Admin, Ct);

        var promote = Task.Run(
            () => _store.UpsertAsync(
                Anna,
                r =>
                {
                    Thread.Sleep(150);
                    return r with { Role = MemberRole.Admin };
                },
                Admin,
                Ct),
            Ct);
        var restrict = Task.Run(
            () => _store.UpsertAsync(
                Anna,
                r =>
                {
                    Thread.Sleep(150);
                    return r with { ShareDefault = ShareDefaults.None };
                },
                Admin,
                Ct),
            Ct);
        await Task.WhenAll(promote, restrict);

        var record = _store.Find(Anna).Record!;
        record.Role.Should().Be(MemberRole.Admin);
        record.ShareDefault.Should().Be(ShareDefaults.None);
    }

    // ------------------------------------------------- unreadable is a refusal, never a default

    [Fact]
    public void AMalformedRecordIsUnavailableNeverNotRegistered()
    {
        // The finding the plan round opened with. "Not registered" means the default, the default is
        // member, and a member may export: a half-written file would promote a developer. Unavailable
        // is a refusal a person can see and an operator can fix.
        WriteRaw(Anna, "{ not json");

        var first = _store.Find(Anna);
        var second = _store.Find(Anna);

        first.Status.Should().Be(MemberLookup.Unavailable, "never NotRegistered — that is the escalation");
        second.Status.Should().Be(MemberLookup.Unavailable);
        _log.Errors.Should().ContainSingle(
            m => m.Contains(RecordPath(Anna)),
            "once per file, not once per request, and naming the file");
    }

    [Fact]
    public async Task AHigherSchemaVersionIsUnavailableEvenWhenEveryFieldIsOneThisBuildKnows()
    {
        // The version is the contract, not the fields. A record above this build's version is refused
        // whole — never read "as far as this build understands it", and never rewritten at the older
        // version by the next edit, which would silently downgrade what the newer build meant.
        var fromTheFuture = MemberRecord.DefaultFor(Anna, 1) with
        {
            SchemaVersion = MemberRecord.CurrentSchemaVersion + 1,
            Role = MemberRole.Dev,
        };
        WriteRecord(Anna, fromTheFuture);
        var bytes = await File.ReadAllBytesAsync(RecordPath(Anna), Ct);

        _store.Find(Anna).Status.Should().Be(MemberLookup.Unavailable, "every field is known; the version alone refuses it");
        var act = () => _store.UpsertAsync(Anna, r => r with { Role = MemberRole.Admin }, Admin, Ct);
        await act.Should().ThrowAsync<MemberRecordUnavailableException>("it is not merged into this build's shape");
        (await File.ReadAllBytesAsync(RecordPath(Anna), Ct)).Should().Equal(bytes, "and not a byte of it was rewritten");
    }

    [Fact]
    public void ARecordWhoseEmailDoesNotMatchItsFilenameIsUnavailable()
    {
        // A restore that mixes files, or an operator editing one by hand: a well-formed record for
        // Bob sitting at Anna's key would otherwise be Found, and Anna would be given Bob's role.
        WriteRecord(Anna, MemberRecord.DefaultFor("bob@example.com", 1) with { Role = MemberRole.Admin });

        var lookup = _store.Find(Anna);

        lookup.Status.Should().Be(MemberLookup.Unavailable, "one person's record must never be applied to another");
        _log.Errors.Should().ContainSingle(
            m => m.Contains(RecordPath(Anna)) && m.Contains("bob@example.com") && m.Contains(Anna),
            "the operator needs the file and both emails to untangle it");
    }

    [Fact]
    public async Task AReadThatCannotOpenTheFileIsUnavailableAndDoesNotPropagate()
    {
        // The gate calls Find on every request; an exception there is a stack trace where a sentence
        // belongs. Another process holding the file exclusively is the ordinary way a read fails.
        await _store.UpsertAsync(Anna, r => r, Admin, Ct);
        MemberLookupResult whileLocked;
        using (new FileStream(RecordPath(Anna), FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            whileLocked = _store.Find(Anna);
        }

        whileLocked.Status.Should().Be(MemberLookup.Unavailable);
        _log.Errors.Should().ContainSingle(m => m.Contains(RecordPath(Anna)));
        _store.Find(Anna).Status.Should().Be(
            MemberLookup.Found,
            "an I/O failure may be transient and is not cached; the next read is the retry");
    }
}
