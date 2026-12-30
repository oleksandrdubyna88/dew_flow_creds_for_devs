using System.Runtime.CompilerServices;
using System.Text.Json;

namespace CredVaultServer;

/// <summary>
/// Filesystem storage for the corporate-recovery setup ceremony: the invites carrying each
/// officer's sealed Shamir share, and the one published organisation public key.
///
/// <para>Same idioms as <see cref="VaultStore"/> deliberately — hashed per-officer directories,
/// atomic temp-then-move writes, streamed listings — because a second storage style in one
/// server is a second set of failure modes to learn.</para>
///
/// <para><b>Everything here is either public or opaque.</b> The invite payload is AES-GCM
/// ciphertext sealed on the initiator's machine under a one-time PIN told to the officers out of
/// band; the published key is the PUBLIC half of an X25519 pair whose private half is, by the
/// time it is published, destroyed and existing only as the shares this store relayed. There is
/// no method on this class that returns a secret, because there is no secret here to return.</para>
/// </summary>
public sealed class OrgRecoveryStore
{
    private readonly string _root;
    private readonly string _invitesDir;
    private readonly string _sessionsDir;
    private readonly string _ceremoniesDir;
    private readonly string _setupPath;
    private readonly string _auditPath;
    /// <summary>One change of a ceremony record at a time: officers acknowledge together, and each change reads, edits and replaces a file.</summary>
    private readonly SemaphoreSlim _ceremonyGate = new(1, 1);

    public OrgRecoveryStore(string dataDir)
    {
        _root = Path.Combine(dataDir, "org-recovery");
        _invitesDir = Path.Combine(_root, "invites");
        _sessionsDir = Path.Combine(_root, "sessions");
        _ceremoniesDir = Path.Combine(_root, "ceremonies");
        _setupPath = Path.Combine(_root, "setup.json");
        _auditPath = Path.Combine(_root, "audit.log");
        Directory.CreateDirectory(_invitesDir);
        Directory.CreateDirectory(_sessionsDir);
        Directory.CreateDirectory(_ceremoniesDir);
    }

    private string InboxFor(string officerEmail) =>
        Path.Combine(_invitesDir, VaultStore.KeyFor(officerEmail));

    // ---------- invites ----------

    public async Task AppendInviteAsync(EscrowInviteItem invite, CancellationToken ct)
    {
        var dir = InboxFor(invite.ToEmail);
        Directory.CreateDirectory(dir);
        await AtomicWriteAsync(
            Path.Combine(dir, invite.Id + ".json"),
            JsonSerializer.SerializeToUtf8Bytes(invite, AppJsonContext.Default.EscrowInviteItem),
            ct);
    }

    /// <summary>
    /// One officer's pending invites, streamed.
    ///
    /// <para>Streamed for the same reason the share inbox is: materialising first puts every
    /// payload live at once on a request anybody in the roster can make.</para>
    /// </summary>
    public async IAsyncEnumerable<EscrowInviteItem> ListInvitesAsync(
        string officerEmail,
        [EnumeratorCancellation] CancellationToken ct)
    {
        var dir = InboxFor(officerEmail);
        if (!Directory.Exists(dir))
        {
            yield break;
        }
        foreach (var path in Directory.EnumerateFiles(dir, "*.json"))
        {
            var invite = await ReadInviteAsync(path, ct);
            if (invite is not null)
            {
                yield return invite;
            }
        }
    }

    /// <summary>
    /// Acknowledge — the officer has sealed the share into their own vault, durably.
    ///
    /// <para>Recorded first, deleted second: a crash between the two leaves an invite that can be acknowledged again. A vault keeps
    /// ONE share, so this one replaced whatever share the officer held: their word for every other ceremony is taken back, and
    /// their invites that are not newer leave the inbox — accepting one of those would overwrite the share just stored.</para>
    /// </summary>
    public async Task<bool> AcknowledgeInviteAsync(string officerEmail, string inviteId, CancellationToken ct)
    {
        var inbox = InboxFor(officerEmail);
        await _ceremonyGate.WaitAsync(ct);
        try
        {
            var path = Path.Combine(inbox, inviteId + ".json");
            var invite = File.Exists(path) ? await ReadInviteAsync(path, ct) : null;
            if (invite is null)
            {
                return false;
            }
            await RecordStoredShareAsync(Officer(officerEmail), invite, ct);
            await DropInvitesUpToAsync(inbox, invite, ct);
            File.Delete(path);
            return true;
        }
        finally
        {
            _ceremonyGate.Release();
        }
    }

    /// <summary>The other ceremonies first: stopped half way, an officer counts for none rather than for two.</summary>
    private async Task RecordStoredShareAsync(string officer, EscrowInviteItem invite, CancellationToken ct)
    {
        foreach (var path in Directory.EnumerateFiles(_ceremoniesDir, "*.json"))
        {
            var other = await ReadCeremonyAsync(Path.GetFileNameWithoutExtension(path), ct);
            if (other is not null && other.SetupId != invite.SetupId && other.Acknowledged.Remove(officer))
            {
                await WriteCeremonyAsync(other, ct);
            }
        }
        var ceremony = await ReadCeremonyAsync(invite.SetupId, ct);
        if (ceremony is null
            || ceremony.CountedInvites.GetValueOrDefault(officer) != invite.Id
            || ceremony.Acknowledged.Contains(officer))
        {
            return;
        }
        ceremony.Acknowledged.Add(officer);
        await WriteCeremonyAsync(ceremony, ct);
    }

    private static async Task DropInvitesUpToAsync(string inbox, EscrowInviteItem accepted, CancellationToken ct)
    {
        foreach (var path in Directory.EnumerateFiles(inbox, "*.json"))
        {
            var invite = await ReadInviteAsync(path, ct);
            if (invite is not null && invite.Id != accepted.Id && invite.CreatedAt <= accepted.CreatedAt)
            {
                File.Delete(path);
            }
        }
    }

    /// <summary>
    /// Who has not yet acknowledged, for the initiator's poll and for the publish guard.
    ///
    /// <para>Answered from the ceremony's record, never from which invites are left: the sweep deletes an invite nobody acted on,
    /// and read as "stored" that would let a key be published whose quorum cannot be assembled. No record: everybody.</para>
    /// </summary>
    public async Task<IReadOnlyList<string>> PendingOfficersAsync(
        string setupId,
        IReadOnlyList<string> officerEmails,
        CancellationToken ct)
    {
        var acknowledged = (await ReadCeremonyAsync(setupId, ct))?.Acknowledged ?? [];
        return [.. officerEmails.Where(officer => !acknowledged.Contains(Officer(officer)))];
    }

    private static string Officer(string email) => email.Trim().ToLowerInvariant();

    /// <summary>Remove invites nobody acted on. An unfinished ceremony must not linger forever.</summary>
    public async Task<int> PruneInvitesOlderThanAsync(TimeSpan maxAge, CancellationToken ct)
    {
        var cutoff = DateTimeOffset.UtcNow - maxAge;
        var pruned = 0;
        foreach (var dir in SafeDirectories(_invitesDir))
        {
            foreach (var path in Directory.EnumerateFiles(dir, "*.json"))
            {
                var invite = await ReadInviteAsync(path, ct);
                if (invite is not null
                    && DateTimeOffset.FromUnixTimeMilliseconds(invite.CreatedAt) < cutoff)
                {
                    File.Delete(path);
                    pruned++;
                }
            }
        }
        return pruned;
    }

    // ---------- the published key ----------

    public async Task<OrgRecoverySetup?> ReadSetupAsync(CancellationToken ct)
    {
        if (!File.Exists(_setupPath))
        {
            return null;
        }
        try
        {
            await using var stream = File.OpenRead(_setupPath);
            return await JsonSerializer.DeserializeAsync(
                stream, AppJsonContext.Default.OrgRecoverySetup, ct);
        }
        catch (Exception e) when (e is JsonException or IOException)
        {
            // A half-written or hand-edited file must not take the server down; it reads as
            // "setup not complete", which refuses enrolment rather than enrolling wrongly.
            return null;
        }
    }

    public async Task WriteSetupAsync(OrgRecoverySetup setup, CancellationToken ct) =>
        await AtomicWriteAsync(
            _setupPath,
            JsonSerializer.SerializeToUtf8Bytes(setup, AppJsonContext.Default.OrgRecoverySetup),
            ct);

    // ---------- the ceremony record ----------

    private string CeremonyPath(string setupId) =>
        Path.Combine(_ceremoniesDir, setupId + ".json");

    /// <summary>
    /// Record this ceremony, or add an officer to the one already recorded. The invite named here is the one that counts from now
    /// on: what the officer acknowledged before was another share.
    /// </summary>
    public async Task NoteInvitedAsync(EscrowInviteItem invite, CancellationToken ct)
    {
        var officer = Officer(invite.ToEmail);
        await _ceremonyGate.WaitAsync(ct);
        try
        {
            // The FIRST inviter owns the ceremony; a later officer posting into it cannot take it over and then publish their own
            // key against its quorum.
            var ceremony = await ReadCeremonyAsync(invite.SetupId, ct) ?? new CeremonyRecord
            {
                SetupId = invite.SetupId,
                InitiatorEmail = invite.FromEmail,
                StartedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            };
            if (!ceremony.Invited.Contains(officer))
            {
                ceremony.Invited.Add(officer);
            }
            ceremony.CountedInvites[officer] = invite.Id;
            ceremony.Acknowledged.Remove(officer);
            await WriteCeremonyAsync(ceremony, ct);
        }
        finally
        {
            _ceremonyGate.Release();
        }
    }

    private Task WriteCeremonyAsync(CeremonyRecord ceremony, CancellationToken ct) =>
        AtomicWriteAsync(
            CeremonyPath(ceremony.SetupId),
            JsonSerializer.SerializeToUtf8Bytes(ceremony, AppJsonContext.Default.CeremonyRecord),
            ct);

    public async Task<CeremonyRecord?> ReadCeremonyAsync(string setupId, CancellationToken ct)
    {
        var path = CeremonyPath(setupId);
        if (!File.Exists(path))
        {
            return null;
        }
        try
        {
            await using var stream = File.OpenRead(path);
            return await JsonSerializer.DeserializeAsync(
                stream, AppJsonContext.Default.CeremonyRecord, ct);
        }
        catch (Exception e) when (e is JsonException or IOException)
        {
            // Unreadable reads as "no such ceremony", which REFUSES a publish rather than
            // allowing one — the safe direction for a guard.
            return null;
        }
    }

    // ---------- break-glass sessions ----------

    private string SessionPath(string sessionId) =>
        Path.Combine(_sessionsDir, sessionId + ".json");

    public async Task WriteSessionAsync(RecoverySession session, CancellationToken ct)
    {
        Directory.CreateDirectory(_sessionsDir);
        Directory.CreateDirectory(_ceremoniesDir);
        await AtomicWriteAsync(
            SessionPath(session.SessionId),
            JsonSerializer.SerializeToUtf8Bytes(session, AppJsonContext.Default.RecoverySession),
            ct);
    }

    public async Task<RecoverySession?> ReadSessionAsync(string sessionId, CancellationToken ct)
    {
        var path = SessionPath(sessionId);
        if (!File.Exists(path))
        {
            return null;
        }
        try
        {
            await using var stream = File.OpenRead(path);
            return await JsonSerializer.DeserializeAsync(
                stream, AppJsonContext.Default.RecoverySession, ct);
        }
        catch (Exception e) when (e is JsonException or IOException)
        {
            return null;
        }
    }

    public void DeleteSession(string sessionId)
    {
        var path = SessionPath(sessionId);
        if (File.Exists(path))
        {
            File.Delete(path);
        }
    }

    /// <summary>Expire sessions past their deadline, contributions and all.</summary>
    public async Task<int> PruneExpiredSessionsAsync(long nowMs, CancellationToken ct)
    {
        if (!Directory.Exists(_sessionsDir))
        {
            return 0;
        }
        var pruned = 0;
        foreach (var path in Directory.EnumerateFiles(_sessionsDir, "*.json"))
        {
            var session = await ReadSessionAsync(Path.GetFileNameWithoutExtension(path), ct);
            if (session is not null && session.ExpiresAt < nowMs)
            {
                File.Delete(path);
                pruned++;
            }
        }
        return pruned;
    }

    // ---------- the audit log ----------

    /// <summary>
    /// Append one line. NDJSON rather than a JSON array so a crash mid-write can cost at most
    /// the line being written, never the readability of every line before it.
    /// </summary>
    public async Task AppendAuditAsync(AuditEntryDto entry, CancellationToken ct)
    {
        Directory.CreateDirectory(_root);
        var line = JsonSerializer.Serialize(entry, AppJsonContext.Default.AuditEntryDto) + "\n";
        await File.AppendAllTextAsync(_auditPath, line, ct);
    }

    /// <summary>Every recorded recovery, newest last. Never pruned — see the maintenance note.</summary>
    public async IAsyncEnumerable<AuditEntryDto> ReadAuditAsync(
        [EnumeratorCancellation] CancellationToken ct)
    {
        if (!File.Exists(_auditPath))
        {
            yield break;
        }
        foreach (var line in await File.ReadAllLinesAsync(_auditPath, ct))
        {
            var entry = TryParseAudit(line);
            if (entry is not null)
            {
                yield return entry;
            }
        }
    }

    private static AuditEntryDto? TryParseAudit(string line)
    {
        if (line.Trim().Length == 0)
        {
            return null;
        }
        try
        {
            return JsonSerializer.Deserialize(line, AppJsonContext.Default.AuditEntryDto);
        }
        catch (JsonException)
        {
            // A torn last line from a crash mid-append. Skipping it must not hide the rest.
            return null;
        }
    }

    // ---------- helpers ----------

    private static IEnumerable<string> SafeDirectories(string root) =>
        Directory.Exists(root) ? Directory.EnumerateDirectories(root) : [];

    private static async Task<EscrowInviteItem?> ReadInviteAsync(string path, CancellationToken ct)
    {
        try
        {
            await using var stream = File.OpenRead(path);
            return await JsonSerializer.DeserializeAsync(
                stream, AppJsonContext.Default.EscrowInviteItem, ct);
        }
        catch (Exception e) when (e is JsonException or IOException)
        {
            // One unreadable invite must not hide the rest of an officer's inbox.
            return null;
        }
    }

    private static async Task AtomicWriteAsync(string path, byte[] content, CancellationToken ct)
    {
        var temp = path + "." + Guid.NewGuid().ToString("N")[..8] + ".tmp";
        await File.WriteAllBytesAsync(temp, content, ct);
        File.Move(temp, path, overwrite: true);
    }
}
