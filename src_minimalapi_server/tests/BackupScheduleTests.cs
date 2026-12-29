using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// When a nightly backup is due — the part nobody can debug in production.
/// </summary>
/// <remarks>
/// A table, because every row here is a night somebody's backup either happened or did not, and the
/// two failures are opposite: sleeping until the hour skips the night on a restart at 02:59, while
/// asking <c>hour == configured</c> skips the whole DAY if the server was down through the window.
/// </remarks>
public class BackupScheduleTests
{
    private static DateTimeOffset At(string utc) => DateTimeOffset.Parse(utc).ToUniversalTime();

    private static long Ms(string utc) => At(utc).ToUnixTimeMilliseconds();

    [Fact]
    public void AServerThatWasDownThroughTheWholeWindowStillTakesTheDaysBackup()
    {
        // `hour == configured` would skip the day entirely, which contradicts the promise to catch up
        // on the way in. The review round caught exactly this.
        BackupSchedule.IsDue(At("2026-09-07T07:00:00Z"), 3, 0).Should().BeTrue();
        BackupSchedule.IsDue(At("2026-09-07T23:55:00Z"), 3, 0).Should().BeTrue("still the same day");
    }

    [Fact]
    public void TheDayBoundaryIsUtcOnBothSidesOfTheComparison()
    {
        // A run at 23:30Z and a question at 00:30Z the next day are different days, and must be —
        // everything persisted here is UTC, so a local boundary would move the schedule for half the
        // world and make "already ran today" mean different things on two hosts.
        BackupSchedule.IsDue(At("2026-09-08T00:30:00Z"), 0, Ms("2026-09-07T23:30:00Z")).Should().BeTrue();
        BackupSchedule.IsDue(At("2026-09-07T23:59:00Z"), 0, Ms("2026-09-07T00:30:00Z")).Should().BeFalse();
    }
}
