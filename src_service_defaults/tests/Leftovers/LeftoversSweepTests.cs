using FluentAssertions;
using Xunit;

namespace CredsForDevs.Tests.Leftovers;

/// <summary>The start-of-run sweep (rule §4): a killed run's folders are collected by the same user's next run, on TWO
/// keys only — scope (the name's owner, the record's owner and the caller are one, and the kernel owner is the caller)
/// and abandonment (the record's liveness is <c>Gone</c>) — and removed BY IDENTITY. What is not its to remove, it
/// names. Every scenario passes a PRIVATE <c>Tmp</c> (an <see cref="OwnedDir"/> of its own), never the real temp root;
/// dead owners are <see cref="UnmatchablePid"/> with the premise asserted; "old" is a last-write time 11 minutes back.
/// The <c>Mine</c> seam stands in for a second uid, which a test cannot have — except in the one scenario that proves
/// COLLECTION through the real <see cref="Scope.IsMine"/>.</summary>
public sealed class LeftoversSweepTests : IDisposable
{
    // Spelled in two pieces: the machine scan reads this file for the bare prefix too (owner decision 3).
    private const string QuarantineWord = "teststo" + "delete-quarantine-";

    private static readonly TimeSpan Old = TimeSpan.FromMinutes(11);

    /// <summary>On macOS every test here stands on the identity read, so the layout self-test must hold first (it fails them all, loudly, when it does not).</summary>
    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    private static string Other => OwnerFixtures.Other;

    private static string OsTag => OperatingSystem.IsWindows() ? "windows" : OperatingSystem.IsMacOS() ? "macos" : "linux";

    private static string OtherTag => OperatingSystem.IsWindows() ? "linux" : "windows";

    // ---- 1 -------------------------------------------------------------------------------------------------------

    [Fact]
    public void A_killed_runs_folder_is_collected_and_a_link_inside_it_never_costs_its_target()
    {
        var tmp = NewTmp();
        var sentinel = _owned.Dir("sentinel");
        File.WriteAllText(Path.Combine(sentinel, "keep.txt"), "must survive");
        var dead = Dead();
        var dir = PlantFolder(tmp, Name("killed"), Rec(dead), withLink: sentinel);

        var result = LeftoversSweep.Run(Options(tmp));

        result.Removed.Should().Equal(dir);
        Directory.Exists(dir).Should().BeFalse();
        File.Exists(dir + ".owner").Should().BeFalse("the claim goes with the folder");
        Quarantines(tmp).Should().BeEmpty();
        File.ReadAllText(Path.Combine(sentinel, "keep.txt")).Should().Be("must survive");
        result.Errors.Should().BeEmpty();
        UnmatchablePid.AssertNoSuchProcess(dead);
    }

    // ---- 2 -------------------------------------------------------------------------------------------------------

    [Fact]
    public void A_live_foreign_unknown_or_unmarked_folder_is_never_reclaimed_however_old()
    {
        var tmp = NewTmp();
        var dead = Dead();
        var me = Owner.This;
        var folders = new Dictionary<string, (string Path, string Reason)>();

        void Plant(string key, string? claim, string reason, bool old = true, Action<string>? alter = null)
        {
            var dir = PlantFolder(tmp, Name(key), claim, old);
            alter?.Invoke(dir);
            if (old) AgeFolder(dir); // the change made its last-write time new again
            folders[key] = (dir, reason);
        }

        Plant("live", Rec(me with { Pid = Environment.ProcessId }), "live");
        Plant("otherowner", Rec(me with { Token = Other }), "unknown");
        Plant("otherhost", Rec(me with { Host = "other@" + OsTag, Pid = dead }), "foreign host");
        Plant("othertag", Rec(me with { Host = me.Host[..me.Host.LastIndexOf('@')] + "@" + OtherTag, Pid = dead }), "foreign host");
        Plant("handsoff", "hands off", "unreadable");
        Plant("toolong", new string('x', 513), "unreadable");
        Plant("oldgrammar", "devbox@" + OsTag + ":" + dead, "unreadable");
        Plant("young", Rec(dead), "young", old: false);
        Plant("clone", null, "other clone", alter: dir => File.WriteAllText(Path.Combine(dir, ".git"), "gitdir: /elsewhere\n"));
        Plant("unmarked", null, "unmarked");
        if (me.Host.EndsWith("@linux", StringComparison.Ordinal))
        {
            Plant("nons", Rec(me with { Pid = dead, Ns = null }), "unknown");
            Plant("otherns", Rec(me with { Pid = dead, Ns = me.Ns + 1 }), "unknown");
        }

        if (me.Start is not null) Plant("start3", Rec(me with { Pid = Environment.ProcessId, Start = me.Start + 3 }), "unknown");
        var mineNo = PlantFolder(tmp, Name("mineno"), Rec(dead));
        var claimNo = PlantFolder(tmp, Name("claimno"), Rec(dead));
        var foreignName = PlantFolder(tmp, Foreign("foreignname"), Rec(dead));
        var deadAnyStart = PlantFolder(tmp, Name("deadstart"), Rec(me with { Pid = dead, Start = (me.Start ?? 1_700_000_000) + 3 }));
        var collected = PlantFolder(tmp, Name("collected"), Rec(dead));

        var result = LeftoversSweep.Run(Options(tmp, mine: path => path != mineNo && path != claimNo + ".owner"));

        using var scope = new FluentAssertions.Execution.AssertionScope();
        foreach (var (key, (dir, reason)) in folders)
        {
            ReasonOf(result, dir).Should().Be(reason, key);
            Directory.Exists(dir).Should().BeTrue($"{key} is kept, whatever its age");
            result.Removed.Should().NotContain(dir, key);
        }

        ReasonOf(result, mineNo).Should().Be("foreign-uid");
        ReasonOf(result, claimNo).Should().Be("foreign-uid", "the Mine seam reaches the claim read too");
        result.Listed.Should().Contain(line => line.StartsWith("foreign: folder " + Path.GetFileName(mineNo), StringComparison.Ordinal));
        result.Listed.Should().Contain(line => line.StartsWith("foreign: folder " + Path.GetFileName(claimNo), StringComparison.Ordinal));
        Directory.Exists(mineNo).Should().BeTrue();
        Directory.Exists(claimNo).Should().BeTrue();
        File.Exists(claimNo + ".owner").Should().BeTrue();
        ReasonOf(result, foreignName).Should().BeNull("another owner's folder is listed, not preserved");
        result.Listed.Should().ContainSingle(line => line.StartsWith("foreign: folder " + Path.GetFileName(foreignName) + " — owner " + Other, StringComparison.Ordinal));
        Directory.Exists(foreignName).Should().BeTrue();
        result.Listed.Should().ContainSingle(line => line == "unmarked: folder " + Path.GetFileName(folders["unmarked"].Path), "an unmarked folder is listed, never collected");
        result.Removed.Should().BeEquivalentTo([deadAnyStart, collected], "a dead pid is answered before the starts are compared");
        Directory.Exists(deadAnyStart).Should().BeFalse();
        Directory.Exists(collected).Should().BeFalse();
        result.Errors.Should().BeEmpty();
        UnmatchablePid.AssertNoSuchProcess(dead);
    }

    [Fact]
    public void A_link_under_an_own_name_is_never_a_candidate_and_never_followed()
    {
        var tmp = NewTmp();
        var target = PlantFolder(_owned.Dir("targets"), Name("target"), null, old: true);
        File.WriteAllText(Path.Combine(target, "keep.txt"), "must survive");
        AgeFolder(target);
        var dead = Dead();
        var link = Path.Combine(tmp, Name("linked"));
        DirectoryLinks.CreateOrSkip(link, target);
        File.WriteAllText(link + ".owner", Rec(dead));
        File.SetLastWriteTimeUtc(link + ".owner", DateTime.UtcNow - Old);
        var plain = PlantFolder(tmp, Name("plain"), Rec(dead));

        var result = LeftoversSweep.Run(Options(tmp));

        result.Removed.Should().Equal(plain);
        result.Removed.Should().NotContain(link);
        result.Preserved.Should().NotContain(p => p.Path == link, "a link is no candidate, so it is not even preserved");
        Directory.Exists(link).Should().BeTrue("the link is still there");
        File.ReadAllText(Path.Combine(target, "keep.txt")).Should().Be("must survive");
        File.Exists(link + ".owner").Should().BeTrue("its claim is untouched");
        result.Errors.Should().BeEmpty();
        UnmatchablePid.AssertNoSuchProcess(dead);
    }

    // ---- 3 -------------------------------------------------------------------------------------------------------

    [Fact]
    public void Only_this_owners_names_of_this_token_are_swept_anchored_in_both_spellings_and_any_case()
    {
        var tmp = NewTmp();
        var dead = Dead();
        string[] outOfScope =
        [
            "x-" + Owned.NameBase + "a-abc123",
            Owned.Prefix[..^1] + OwnedToken.RepoToken + "-a-abc123", // the word glued to the token with no separator: not a name of this sweep
            Owned.Prefix + OwnerToken.This + "-conventions-a-abc123",
            Owned.Prefix + OwnerToken.This + "-mcpx-a-abc123",
            "mcp-workspace-abc123",
        ];
        var survivors = new List<string>();
        foreach (var name in outOfScope)
        {
            survivors.Add(PlantFolder(tmp, name, Rec(dead)));
            survivors.Add(PlantFolder(tmp, name + "-unmarked", null));
        }

        var legacyName = Owned.Prefix + OwnedToken.RepoToken + "-a-abc123";
        var legacy = PlantFolder(tmp, legacyName, Rec(dead));
        var upper = PlantFolder(tmp, Owned.NameBase.ToUpperInvariant() + "A-XYZ123", Rec(dead));
        var underscore = PlantFolder(tmp, Owned.NameBase.ToLowerInvariant().Replace('-', '_') + "a_xyz123", Rec(dead));

        var result = LeftoversSweep.Run(Options(tmp));

        result.Removed.Should().BeEquivalentTo([upper, underscore], "case-insensitive, both separators");
        survivors.Concat([legacy]).Should().OnlyContain(path => Directory.Exists(path), "everything else survives untouched");
        result.Preserved.Should().Equal([(legacy, "legacy")], "an out-of-scope name appears in no list");
        var line = result.Listed.Should().ContainSingle().Subject;
        line.Should().StartWith("legacy: folder " + legacyName + " — remove with: ");
        line.Should().Contain(legacy).And.Contain(legacy + ".owner", "the exact command names the folder and its claim");
        result.Errors.Should().BeEmpty();
        UnmatchablePid.AssertNoSuchProcess(dead);
    }

    // ---- helpers -------------------------------------------------------------------------------------------------

    private string NewTmp() => _owned.Dir("sweep");

    private static string Name(string what) => Owned.NameBase + what + "-abc123";

    private static string Foreign(string what) => Owned.NameBase.Replace(OwnerToken.This, Other) + what + "-abc123";

    private static long Dead()
    {
        var pid = UnmatchablePid.Next();
        UnmatchablePid.AssertNoSuchProcess(pid);
        return pid;
    }

    /// <summary>A claim's text: this process's record with the pid of the owner it claims.</summary>
    private static string Rec(long pid) => Rec(Owner.This with { Pid = pid });

    private static string Rec(Owner owner) => owner.Format() + "\n";

    private static SweepOptions Options(
        string tmp, Func<string, bool>? mine = null, SweepHooks? hooks = null, DateTimeOffset? now = null) =>
        new(tmp, now ?? DateTimeOffset.UtcNow, LeftoversSweep.MinAge, Liveness.ProbeProcess, mine ?? (_ => true), hooks);

    private static string? ReasonOf(SweepResult result, string path) =>
        result.Preserved.Where(p => p.Path == path).Select(p => p.Reason).SingleOrDefault();

    private static string[] Quarantines(string tmp) =>
        [.. Directory.GetFileSystemEntries(tmp).Where(p => Path.GetFileName(p).Contains(QuarantineWord, StringComparison.OrdinalIgnoreCase))];

    /// <summary>A folder with a file in it (and optionally a top-level link), its claim beside it, both aged.</summary>
    private static string PlantFolder(string tmp, string name, string? claim, bool old = true, string? withLink = null)
    {
        var dir = Path.Combine(tmp, name);
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, "file.txt"), "x");
        if (withLink is not null) DirectoryLinks.CreateOrSkip(Path.Combine(dir, "top"), withLink);
        if (claim is not null) File.WriteAllText(dir + ".owner", claim);
        if (!old) return dir;
        AgeFolder(dir);
        if (claim is not null) File.SetLastWriteTimeUtc(dir + ".owner", DateTime.UtcNow - Old);
        return dir;
    }

    private static void AgeFolder(string dir) => Directory.SetLastWriteTimeUtc(dir, DateTime.UtcNow - Old);
}
