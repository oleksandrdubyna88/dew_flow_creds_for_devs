using CredsForDevs.ServiceDefaults;
using CredsForDevs.ServiceDefaults.Tests.Support;
using FluentAssertions;

namespace CredsForDevs.ServiceDefaults.Tests;

/// <summary>The start and exit lines every serving host writes, and the words its reasons are written as.</summary>
public sealed class HostRunTests
{
    [Fact]
    public void The_parent_pid_is_known_on_every_platform_this_runs_on()
    {
        // The test runner always has a parent; 0 would mean the platform call silently failed.
        ParentProcess.Id().Should().BePositive();
    }
}
