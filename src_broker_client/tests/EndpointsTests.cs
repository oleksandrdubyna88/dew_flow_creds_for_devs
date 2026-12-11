using System.Text.Json;
using CredsBroker;
using CredsForDevs.ServiceDefaults.Tests.Support;
using CredsForDevs.Tests.Leftovers;
using FluentAssertions;

namespace CredsBroker.Tests;

/// <summary>
/// Finding a window by its announcement, and the alias grammar that decides whether the second
/// argument is a name or a token.
/// </summary>
public sealed class EndpointsTests : IDisposable
{
    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    private string Temp() => _owned.Dir("endpoints");

    private static void Write(string dir, int pid, int port, string startedAt, string? socket = null)
    {
        var json = JsonSerializer.Serialize(
            new Endpoint(pid, port, socket, startedAt),
            BrokerJsonContext.Default.Endpoint);
        File.WriteAllText(Path.Combine(dir, $"window-{pid}.json"), json);
    }

    [Fact]
    public void An_announcement_is_read_back()
    {
        var dir = Temp();
        Write(dir, pid: 42, port: 51234, startedAt: "2026-08-26T10:00:00.000Z");

        var found = Endpoints.Read(dir);

        found.Should().HaveCount(1);
        found[0].Port.Should().Be(51234);
        found[0].Pid.Should().Be(42);
    }

    [Fact]
    public void The_newest_window_is_tried_first()
    {
        // The window a person just opened is the one they mean.
        var dir = Temp();
        Write(dir, pid: 1, port: 1000, startedAt: "2026-08-26T09:00:00.000Z");
        Write(dir, pid: 2, port: 2000, startedAt: "2026-08-26T11:00:00.000Z");

        Endpoints.Read(dir).Select(e => e.Pid).Should().ContainInOrder(2, 1);
    }

    [Fact]
    public void A_half_written_or_foreign_file_is_skipped_rather_than_thrown_over()
    {
        // A window killed mid-announce leaves exactly this, and it must not hide the others.
        var dir = Temp();
        Write(dir, pid: 1, port: 1000, startedAt: "2026-08-26T09:00:00.000Z");
        File.WriteAllText(Path.Combine(dir, "window-99.json"), "{\"pid\": 99, \"por");
        File.WriteAllText(Path.Combine(dir, "window-98.json"), "{\"unrelated\": true}");
        File.WriteAllText(Path.Combine(dir, "notes.txt"), "not an announcement");

        Endpoints.Read(dir).Select(e => e.Pid).Should().Equal(1);
    }

    [Fact]
    public void An_impossible_port_or_pid_is_refused()
    {
        var dir = Temp();
        Write(dir, pid: 1, port: 0, startedAt: "2026-08-26T09:00:00.000Z");
        Write(dir, pid: 2, port: 70000, startedAt: "2026-08-26T09:00:00.000Z");
        Write(dir, pid: 3, port: 1234, startedAt: "2026-08-26T09:00:00.000Z");

        Endpoints.Read(dir).Select(e => e.Pid).Should().Equal(3);
    }

    [Fact]
    public void A_missing_directory_is_an_empty_list_rather_than_a_crash()
    {
        // testsToDelete-exempt: raw-temp — a folder nothing creates: the test asks for one that is absent on purpose
        Endpoints.Read(Path.Combine(Owned.TempRoot(), "does-not-exist-" + Guid.NewGuid())).Should().BeEmpty();
        Endpoints.Read(null).Should().BeEmpty();
    }

    [Fact]
    public void The_override_wins_over_the_platform_default()
    {
        Endpoints.DirectoryFor("/custom/place", appData: "C:/AppData", home: "/home/dev", isWindows: true)
            .Should().Be("/custom/place");
    }

    [Fact]
    public void The_default_follows_the_platform()
    {
        Endpoints.DirectoryFor(null, appData: "C:/AppData", home: null, isWindows: true)
            .Should().Contain("AppData").And.Contain("globalStorage");

        Endpoints.DirectoryFor(null, appData: null, home: "/home/dev", isWindows: false)
            .Should().Contain("/home/dev").And.Contain(".config");
    }

    [Fact]
    public void With_nothing_to_go_on_there_is_no_directory_rather_than_a_wrong_one()
    {
        // Better to say "I do not know where to look" than to invent a path and report that
        // nothing is running.
        Endpoints.DirectoryFor(null, appData: null, home: null, isWindows: true).Should().BeNull();
        Endpoints.DirectoryFor(null, appData: null, home: null, isWindows: false).Should().BeNull();
        Endpoints.DirectoryFor("   ", appData: null, home: null, isWindows: false).Should().BeNull();
    }

    // --- a window that is provably gone costs no probe (PLAN_stale_endpoint_files_slow_every_refusal.md §4.3) -----

    [Fact]
    public void A_window_whose_process_has_exited_is_not_handed_to_a_walk()
    {
        // The measured case: 33 of 35 announcements named a pid that no longer existed, and each cost a probe.
        var dir = Temp();
        var dead = StaleWindows.ExitedPids(3);
        foreach (var pid in dead)
        {
            Write(dir, pid, port: 50000 + (pid % 10000), startedAt: "2026-10-11T10:00:00.000Z");
        }
        Write(dir, Environment.ProcessId, port: 1234, startedAt: "2026-10-11T09:00:00.000Z");

        Endpoints.ReadLive(dir).Select(e => e.Pid).Should().Equal(
            [Environment.ProcessId],
            "an announcement whose pid is gone ({0}) cannot be a live window, so a walk must not dial it",
            string.Join(", ", dead));
    }

    [Fact]
    public void Reading_the_live_windows_never_changes_the_folder()
    {
        // The files are the extension's. A client that proved a window dead says nothing about it on disk.
        var dir = Temp();
        foreach (var pid in StaleWindows.ExitedPids(2))
        {
            Write(dir, pid, port: 40000 + (pid % 10000), startedAt: "2026-10-11T10:00:00.000Z");
        }
        var before = StaleWindows.Snapshot(dir);

        _ = Endpoints.ReadLive(dir);

        StaleWindows.Snapshot(dir).Should().Equal(before);
    }

    [Fact]
    public void Only_a_pid_that_is_gone_counts_as_gone()
    {
        Endpoints.PidIsGone(Environment.ProcessId).Should().BeFalse("this process is running");
        Endpoints.PidIsGone(StaleWindows.ExitedPids(1)[0]).Should().BeTrue("that process was started and has exited");

        // A process this user may not open is still a process: on Windows the System process, elsewhere init. The
        // probe decides about it, as it always did — a pid check that read "cannot open" as "gone" would skip a live
        // window of another session.
        Endpoints.PidIsGone(OperatingSystem.IsWindows() ? 4 : 1).Should().BeFalse();
    }

    [Fact]
    public void The_plain_read_still_returns_every_announcement()
    {
        // RelayPipe reads agent addresses through Read, and the MCP's diagnostic counts what was announced — neither
        // is a probe walk, and neither may lose a file to the pid check.
        var dir = Temp();
        var dead = StaleWindows.ExitedPids(1)[0];
        Write(dir, dead, port: 4242, startedAt: "2026-10-11T10:00:00.000Z");

        Endpoints.Read(dir).Select(e => e.Pid).Should().Equal(dead);
    }

    // --- the window that asked (PLAN_open_terminal_attaches_a_session.md S6) ------------------------------------------

    private static Endpoint Window(int pid, string startedAt) => new(pid, 40000 + pid, null, startedAt);

    private static readonly IReadOnlyList<Endpoint> ThreeNewestFirst =
    [
        Window(30, "2026-12-05T12:00:00.000Z"),
        Window(20, "2026-12-05T11:00:00.000Z"),
        Window(10, "2026-12-05T10:00:00.000Z"),
    ];

    [Fact]
    public void The_window_that_asked_goes_first_and_the_others_keep_their_order()
    {
        Endpoints.Preferred(ThreeNewestFirst, 10).Select(e => e.Pid).Should().Equal(10, 30, 20);
        Endpoints.Preferred(ThreeNewestFirst, 20).Select(e => e.Pid).Should().Equal(20, 30, 10);
    }

    [Fact]
    public void The_newest_window_asked_is_already_first_and_nothing_moves()
    {
        Endpoints.Preferred(ThreeNewestFirst, 30).Select(e => e.Pid).Should().Equal(30, 20, 10);
    }

    [Fact]
    public void No_value_an_unknown_pid_or_a_non_positive_one_gives_the_order_it_was_given()
    {
        foreach (var pid in new int?[] { null, 99, 0, -5, int.MaxValue })
        {
            Endpoints.Preferred(ThreeNewestFirst, pid).Select(e => e.Pid).Should().Equal([30, 20, 10], "pid {0} names no window of the list", pid);
        }
    }

    [Fact]
    public void An_empty_list_stays_empty_and_the_input_is_never_changed()
    {
        Endpoints.Preferred([], 10).Should().BeEmpty();

        _ = Endpoints.Preferred(ThreeNewestFirst, 10);

        ThreeNewestFirst.Select(e => e.Pid).Should().Equal(30, 20, 10);
    }

    [Fact]
    public void Preferring_a_window_that_the_list_no_longer_holds_cannot_bring_a_dead_one_back()
    {
        // The list is what ReadLive gave: a window whose process is gone is not in it, so preferring its pid finds nothing.
        var dir = Temp();
        var dead = StaleWindows.ExitedPids(1)[0];
        Write(dir, dead, port: 41000, startedAt: "2026-12-05T13:00:00.000Z");
        Write(dir, Environment.ProcessId, port: 1234, startedAt: "2026-12-05T09:00:00.000Z");

        Endpoints.Preferred(Endpoints.ReadLive(dir), dead).Select(e => e.Pid).Should().Equal(Environment.ProcessId);
    }

    [Theory]
    [InlineData("1", 1)]
    [InlineData("4242", 4242)]
    [InlineData("2147483647", int.MaxValue)]
    public void A_window_number_is_plain_digits(string text, int expected)
    {
        Endpoints.WindowFrom(text).Should().Be(expected);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("0")]
    [InlineData("-5")]
    [InlineData("+5")]
    [InlineData(" 12")]
    [InlineData("12 ")]
    [InlineData("12\n")]
    [InlineData("1e3")]
    [InlineData("0x10")]
    [InlineData("12.5")]
    [InlineData("abc")]
    [InlineData("٣٤")]
    [InlineData("2147483648")]
    [InlineData("99999999999999999999")]
    public void Anything_else_is_no_window_number(string? text)
    {
        Endpoints.WindowFrom(text).Should().BeNull();
    }
}
