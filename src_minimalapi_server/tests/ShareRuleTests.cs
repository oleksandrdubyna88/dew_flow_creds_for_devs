using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// The project share rule as a truth table — the one boundary of epic 3 the server itself enforces.
/// </summary>
/// <remarks>
/// A table rather than a reading of the endpoint, for the reason <c>CallerStandingTests</c> gives: the
/// interesting part is the set of branches, and a branch nobody enumerated is the one that fails open.
/// Three outcomes, never a bool — a record this build cannot read must not be able to read as "not on
/// that project".
/// </remarks>
public sealed class ShareRuleTests
{
    private const string Project = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    private const string Other = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    private static MemberRecord Member(string role, string share, params string[] projects) =>
        MemberRecord.DefaultFor("someone@example.com", 0) with
        {
            Role = role,
            ShareDefault = share,
            Projects = [.. projects.Select(p => new ProjectAssignment(p, ProjectMemberRequest.Inherit))],
        };

    private static ShareRuleFacts Facts(
        MemberLookupResult sender,
        string? projectId = Project,
        ProjectResult? project = null,
        MemberLookupResult? recipient = null,
        bool corpMode = true,
        bool senderIsOfficer = false) =>
        new(
            corpMode,
            senderIsOfficer,
            sender,
            projectId,
            () => project ?? ProjectResult.Of(new ProjectRecord(Project, "Atlas", "cto@example.com", 0, false, 0, "cto@example.com")),
            () => recipient ?? MemberLookupResult.Found(Member(MemberRole.Member, ShareDefaults.Project, Project)));

    private static MemberLookupResult Dev(params string[] projects) =>
        MemberLookupResult.Found(Member(MemberRole.Dev, ShareDefaults.Project, projects));

    [Fact]
    public void ADeveloperSharingFromNoProjectIsRefused()
    {
        var decision = ShareRule.Decide(Facts(Dev(Project), projectId: null));

        decision.Verdict.Should().Be(ShareVerdict.Refuse);
        decision.Message.Should().Contain("project folder");
    }

    [Fact]
    public void ADeveloperSharingFromAProjectTheyAreNotOnIsRefused()
    {
        // EffectiveShare answers `none` for an absent assignment — story 1's rule, and the reason it
        // does not fall through to the person's own default.
        var decision = ShareRule.Decide(Facts(Dev(Other)));

        decision.Verdict.Should().Be(ShareVerdict.Refuse);
        decision.Message.Should().Contain("may not share");
    }

    [Fact]
    public void ADeveloperWhoseAssignmentSaysNoneIsRefused()
    {
        var denied = MemberLookupResult.Found(
            MemberRecord.DefaultFor("dev@example.com", 0) with
            {
                Role = MemberRole.Dev,
                ShareDefault = ShareDefaults.Project,
                Projects = [new ProjectAssignment(Project, ShareDefaults.None)],
            });

        ShareRule.Decide(Facts(denied)).Verdict.Should().Be(ShareVerdict.Refuse);
    }

    [Fact]
    public void ADeveloperWhoseRoleDefaultIsNoneIsRefusedOnAnInheritedAssignment()
    {
        var inherited = MemberLookupResult.Found(Member(MemberRole.Dev, ShareDefaults.None, Project));

        ShareRule.Decide(Facts(inherited)).Verdict.Should().Be(ShareVerdict.Refuse,
            "`inherit` re-reads the role's default every time rather than freezing it at assignment");
    }

    [Fact]
    public void AProjectThatIsGoneOrClosedRefusesADevelopersShare()
    {
        var archived = ProjectResult.Of(
            new ProjectRecord(Project, "Atlas", "cto@example.com", 0, true, 0, "cto@example.com"));

        ShareRule.Decide(Facts(Dev(Project), project: ProjectResult.Absent))
            .Verdict.Should().Be(ShareVerdict.Refuse);
        ShareRule.Decide(Facts(Dev(Project), project: archived))
            .Verdict.Should().Be(ShareVerdict.Refuse, "a closed engagement is not a channel");
    }

    [Fact]
    public void AProjectFileThisBuildCannotReadIsUnavailableAndNeverARefusal()
    {
        ShareRule.Decide(Facts(Dev(Project), project: ProjectResult.Unreadable))
            .Verdict.Should().Be(ShareVerdict.Unavailable);
    }
}
