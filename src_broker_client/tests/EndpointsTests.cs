using System.Text.Json;
using CredsBroker;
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
}
