using CredsForDevs.Tests.Leftovers;
using FluentAssertions;
using Xunit;

namespace CredsCli.Tests;

/// <summary>
/// That the box generated shell commands run in (<see cref="ShellSandbox"/>) denies what it says it denies. A
/// boundary nobody tried to cross is a comment.
/// </summary>
public sealed class ShellSandboxTests : IDisposable
{
    private static readonly string[] NoTools = [];

    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();
    private string? _root;

    private string Root => _root ??= _owned.Dir("box");

    public void Dispose() => _owned.Dispose();

    private async Task<ShellSandbox.Ran> RunAsync(string command, TimeSpan? bound = null)
    {
        var cancel = TestContext.Current.CancellationToken;
        if (await ShellSandbox.UnavailableAsync(Root, NoTools, cancel) is { } why)
        {
            Assert.Skip(why);
        }

        var environment = new Dictionary<string, string> { ["PATH"] = "/usr/bin" };
        return await ShellSandbox.RunAsync(command, string.Empty, Root, Root, environment, NoTools, bound ?? ShellSandbox.DefaultBound, cancel);
    }

    [Fact]
    public async Task The_box_shows_no_file_of_this_machine_no_windows_disk_and_none_of_this_process_s_environment()
    {
        // A file that is certainly on this machine: the repository's own solution file. Its folders may exist in the
        // box as empty path steps when the owned folder is below them; the file may not.
        var here = Directory.GetFiles(CredsForDevs.Tests.RepositoryRoot.Path, "*.slnx")[0];
        File.Exists(here).Should().BeTrue();
        var quoted = "'" + here.Replace("'", "'\\''", StringComparison.Ordinal) + "'";

        // `set` is the shell's own list of variables: there is no `env` in the box to ask.
        var ran = await RunAsync($"for p in {quoted} /mnt/c /root /run/user /proc/version /etc/passwd; do if [ -e \"$p\" ]; then echo \"SEEN $p\"; fi; done; set");

        ran.Should().Match<ShellSandbox.Ran>(r => r.Exit == 0 && !r.TimedOut && !r.OutputCut, ran.Stderr);
        ran.Stdout.Should().NotContain("SEEN", "nothing of the machine is in the box but the C library and the named tools");
        ran.Stdout.Should().Contain("PATH='/usr/bin'", "the environment is the dictionary that was given");
        ran.Stdout.Split('\n').Should().NotContain(line => line.StartsWith("HOME=", StringComparison.Ordinal), "this process's own variables do not cross");
    }

    [Fact]
    public async Task Only_the_owned_folder_can_be_written()
    {
        // A second folder this user MAY write, outside the box's one: a refusal there is the box's, not a file mode's.
        var elsewhere = _owned.Dir("out");
        elsewhere.Should().NotContain("'");

        var ran = await RunAsync(
            $"echo inside > kept; echo \"owned=$?\"; echo outside > '{elsewhere}/escaped'; echo \"elsewhere=$?\"; echo outside > /escaped; echo \"root=$?\"");

        ran.Stdout.Should().Contain("owned=0");
        ran.Stdout.Should().NotContain("elsewhere=0").And.NotContain("root=0");
        File.ReadAllText(Path.Combine(Root, "kept")).Should().Be("inside\n");
        File.Exists(Path.Combine(elsewhere, "escaped")).Should().BeFalse("a folder of this user that the box was not given is not there to write");
    }

    [Fact]
    public async Task A_tool_that_was_not_named_is_not_there_to_start()
    {
        var ran = await RunAsync("ls; echo \"ls=$?\"; mkdir made; echo \"mkdir=$?\"");

        ran.Stdout.Should().Contain("ls=127").And.Contain("mkdir=127", "the box holds sh and the tools the caller named: here none");
        Directory.Exists(Path.Combine(Root, "made")).Should().BeFalse();
    }

    [Fact]
    public async Task A_command_that_never_ends_is_ended_at_the_bound()
    {
        var started = DateTime.UtcNow;

        var ran = await RunAsync("while :; do :; done", TimeSpan.FromSeconds(2));

        ran.TimedOut.Should().BeTrue("an endless generated command fails its test; it does not hang the suite");
        (DateTime.UtcNow - started).Should().BeLessThan(TimeSpan.FromSeconds(20));
    }

    [Fact]
    public async Task Output_past_the_cap_is_cut_and_the_run_says_so()
    {
        // 20,000 lines of eleven characters: more than three times the cap.
        var ran = await RunAsync("i=0; while [ \"$i\" -lt 20000 ]; do echo 0123456789; i=$((i+1)); done");

        ran.Exit.Should().Be(0, ran.Stderr);
        ran.OutputCut.Should().BeTrue();
        ran.Stdout.Length.Should().Be(ShellSandbox.OutputCap);
    }
}
