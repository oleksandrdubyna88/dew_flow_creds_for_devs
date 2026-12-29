using System.Diagnostics;
using FluentAssertions;
using Xunit;

namespace CredsForDevs.Tests.Leftovers;

/// <summary>The end-of-run audit (S4 scenarios 7 and 7a): it names only what THIS run claimed, it sees an undisposed folder under
/// any parent and a disposal that gave up, and its message carries each group under its own words. Every scenario that lists a
/// temp root passes a PRIVATE one; the kernel-owner seam stands in for the OS so the answers are the same on an elevated runner.</summary>
public sealed class LeftoversAuditTests : IDisposable
{
    private static readonly Func<string, bool> Mine = _ => true;

    /// <summary>No <c>TESTSTODELETE_RUN</c>: this process writes its own record, whatever the environment of the run that started it.</summary>
    private static readonly Func<string, string?> NoEnv = _ => null;

    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    private static string Other => OwnerFixtures.Other;

    // ---- 7 ---------------------------------------------------------------------------------------------------------------

    [Fact]
    public void The_audit_names_only_what_this_run_claimed()
    {
        var tmp = _owned.Dir("audit-tmp");
        var me = Owner.This;
        var dead = UnmatchablePid.Next();
        var foreignHost = me with { Host = "other@" + (OperatingSystem.IsWindows() ? "windows" : "linux") };
        var ours = Plant(tmp, Owned.NameFor("ours"), me);
        Plant(tmp, Owned.NameFor("dead"), me with { Pid = dead });
        Plant(tmp, Owned.NameFor("otherowner"), me with { Token = Other });
        Plant(tmp, Owned.NameFor("otherhost"), foreignHost);
        Plant(tmp, Owned.NameFor("unclaimed"), claim: null);
        Plant(tmp, Owned.Prefix + OwnerToken.This + "-zzz-notmine-abc123", me);
        var orphan = Path.Combine(tmp, Owned.NameFor("orphan") + ".owner");
        File.WriteAllText(orphan, me.Format() + "\n");
        File.WriteAllText(Path.Combine(tmp, Owned.NameFor("orphan-dead") + ".owner"), (me with { Pid = dead }).Format() + "\n");

        var claimed = LeftoversAudit.ClaimedBy(tmp, me, Mine, NoEnv);

        claimed.Should().BeEquivalentTo([ours, orphan]);
    }


    // ---- A: a sibling child of the same run -----------------------------------------------------------------------------

    [Fact]
    public void A_sibling_childs_folder_survives_the_audit_of_a_run_whose_record_it_shares()
    {
        // Rule §3: every child of a run writes the run's record, so the folders of a sibling that is still working carry a
        // record this process is not. The first child to finish must not take them.
        var tmp = _owned.Dir("audit-sibling-tmp");
        using var sibling = LiveProcess.Start();
        var run = sibling.Record();
        string? Env(string name) => name == "TESTSTODELETE_RUN" ? run.Format() : null;
        var folder = Plant(tmp, Owned.NameFor("sibling"), run);
        File.WriteAllText(Path.Combine(folder, "data.txt"), "sibling's data");

        var audit = () => LeftoversSweepFixture.RealAudit(tmp, [], Mine, Env);

        audit.Should().NotThrow("nothing this process made is left");
        File.ReadAllText(Path.Combine(folder, "data.txt")).Should().Be("sibling's data");
        File.Exists(folder + ".owner").Should().BeTrue("the sibling's claim is not this process's to remove");
    }

    // ---- B: the removal is by identity ----------------------------------------------------------------------------------

    [Fact]
    public void A_folder_replaced_between_discovery_and_removal_survives_the_audit()
    {
        var tmp = _owned.Dir("audit-replaced-tmp");
        var me = Owner.This;
        var folder = Plant(tmp, Owned.NameFor("replaced"), me);
        var hooks = new SweepHooks(AfterVerdict: judged =>
        {
            // Aside first, then the new one, then the old one is deleted: an inode freed first is reused by the next mkdir.
            var aside = judged + "-aside";
            Directory.Move(judged, aside);
            Directory.CreateDirectory(judged);
            File.WriteAllText(Path.Combine(judged, "new.txt"), "a different folder");
            Directory.Delete(aside, recursive: true);
        });

        var run = () => LeftoversAudit.Run(tmp, me, [], Mine, NoEnv, hooks);

        run.Should().Throw<InvalidOperationException>("the folder was this run's when it was found");
        File.ReadAllText(Path.Combine(folder, "new.txt")).Should().Be("a different folder", "what stands there now was never judged");
        Directory.GetFileSystemEntries(tmp).Select(Path.GetFileName).Should().OnlyContain(n => !n!.Contains("quarantine", StringComparison.Ordinal), "nothing was renamed away");
    }

    private static string Plant(string tmp, string name, Owner? claim)
    {
        var dir = Path.Combine(tmp, name);
        Directory.CreateDirectory(dir);
        if (claim is not null) File.WriteAllText(dir + ".owner", claim.Format() + "\n");
        return dir;
    }

    /// <summary>A live process of this user that is not this one (a sibling child of the run): <c>sleep</c>, or <c>ping</c> on Windows.</summary>
    private sealed class LiveProcess : IDisposable
    {
        private readonly Process _process;

        private LiveProcess(Process process) => _process = process;

        public static LiveProcess Start()
        {
            var start = OperatingSystem.IsWindows()
                ? new ProcessStartInfo("ping") { ArgumentList = { "-n", "120", "127.0.0.1" } }
                : new ProcessStartInfo("sleep") { ArgumentList = { "120" } };
            start.UseShellExecute = false;
            start.RedirectStandardOutput = true;
            start.CreateNoWindow = true;
            return new LiveProcess(Process.Start(start) ?? throw new InvalidOperationException("the process did not start"));
        }

        /// <summary>The owner record of that process, as a run hands it down.</summary>
        public Owner Record() => Owner.This with { Pid = _process.Id, Start = OperatingSystem.IsLinux() ? Liveness.ReadLinuxStart(_process.Id) : null };

        public void Dispose()
        {
            _process.Kill(entireProcessTree: true);
            _process.WaitForExit();
            _process.Dispose();
        }
    }
}
