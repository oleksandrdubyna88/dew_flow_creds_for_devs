using CredsForDevs.Tests.Leftovers;
using Serilog.Parsing;

namespace CredVaultServer.Tests;

/// <summary>
/// The ported logging sinks (research/PLAN_tails.md T8 → research/PLAN_logging_convention.md).
///
/// <para>The escape-count test repeats the family rule's own measurement shape, control
/// included: the rule exists because Serilog's console theme wrote ZERO escapes to a redirected
/// stream while a by-hand control wrote four — so a test that only counted the sink's escapes
/// could pass against a pipeline that strips them. The control is what makes the number mean
/// something.</para>
/// </summary>
public class LoggingSinkTests : IDisposable
{
    private readonly OwnedScope _owned = DarwinLayout.FreshOwnedScope();

    public void Dispose() => _owned.Dispose();

    // ---------------------------------------------------------------- LogRetention

    [Fact]
    public void Retention_DeletesOnlyExpiredDayFolders_AndNeverToday()
    {
        var today = new DateOnly(2026, 08, 27);
        var folders = new[]
        {
            "2026-08-27",       // today — kept
            "2026-08-14",       // 13 days — kept at 14
            "2026-08-13",       // exactly 14 days — kept (cutoff is strictly older)
            "2026-08-12",       // 15 days — pruned
            "2026-07-01",       // long gone — pruned
            "not-a-date",       // not ours — left alone
        };

        var pruned = LogRetention.FoldersToPrune(folders, today, retainDays: 14);

        Assert.Equal(["2026-08-12", "2026-07-01"], pruned);
    }
}
