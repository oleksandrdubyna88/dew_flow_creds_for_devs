using System.Net;
using System.Text.Json;
using FluentAssertions;

namespace CredVaultServer.Tests;

/// <summary>
/// The six project routes over the wire: who may call them, what each refusal says, and — the part
/// that is not a status code — that every mutation leaves a row somebody can read back OUT of the
/// event log.
/// </summary>
/// <remarks>
/// The rows are asserted from the log rather than from the response for the reason epic 1 recorded as
/// its sharpest finding: a log nothing is REQUIRED to write to is a log that quietly stays empty until
/// the day somebody needs the history. Epic 4 ships the reader; these rows are what it will read.
/// </remarks>
[Collection(ServerCollection.Name)]
public sealed class OrgProjectsAdminTests
{
    private static string Alice => $"alice@{VaultServer.Domain}";

    private static string Bob => $"bob@{VaultServer.Domain}";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static Task<HttpResponseMessage> CreateAsync(HttpClient admin, string name) =>
        Corp.PostJsonAsync(admin, "/api/org/projects", $$"""{"name":{{JsonSerializer.Serialize(name)}}}""");

    private static async Task<string> NewProjectAsync(HttpClient admin, string name = "Atlas")
    {
        var response = await CreateAsync(admin, name);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return (await Corp.BodyAsync(response)).GetProperty("id").GetString()!;
    }

    private static Task<HttpResponseMessage> AssignAsync(HttpClient admin, string id, string email, string share = "inherit") =>
        Corp.PutJsonAsync(admin, $"/api/org/projects/{id}/members/{email}", $$"""{"share":"{{share}}"}""");

    private static Task<HttpResponseMessage> UnassignAsync(HttpClient admin, string id, string email, string query) =>
        admin.DeleteAsync($"/api/org/projects/{id}/members/{email}{query}", Ct);

    private static async Task<JsonElement> ListAsync(HttpClient client)
    {
        var response = await client.GetAsync("/api/org/projects", Ct);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(Ct)).RootElement.Clone();
    }

    [Fact]
    public async Task ARenameDoesNotUnarchive()
    {
        // The trap `SetActiveRequest` documents one epic earlier: a positional bool the client omitted
        // binds false, and every rename would have quietly reopened a closed project.
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        var id = await NewProjectAsync(cto);
        await Corp.PutJsonAsync(cto, $"/api/org/projects/{id}", """{"archived":true}""");

        await Corp.PutJsonAsync(cto, $"/api/org/projects/{id}", """{"name":"Atlas II"}""");

        var listed = (await ListAsync(cto)).EnumerateArray().Single();
        listed.GetProperty("archived").GetBoolean().Should().BeTrue();
        listed.GetProperty("name").GetString().Should().Be("Atlas II");
    }

    [Fact]
    public async Task AssigningPutsTheProjectOnTheirRecordAndLeavesARow()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);
        var id = await NewProjectAsync(cto, "Atlas");

        (await AssignAsync(cto, id, Alice, "project")).StatusCode.Should().Be(HttpStatusCode.NoContent);

        Corp.ReadRecord(server, Alice).Projects.Should().ContainSingle()
            .Which.Should().BeEquivalentTo(new ProjectAssignment(id, "project"));
        var row = Corp.Rows(server, OrgEventKinds.ProjectAssigned).Should().ContainSingle().Subject;
        row.Subject.Should().Be(Alice);
        row.Project.Should().Be(id);
        row.Detail.Should().Be("project");
    }

    [Fact]
    public async Task AssigningTwiceReplacesTheOverrideRatherThanRepeatingTheProject()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);
        var id = await NewProjectAsync(cto);

        await AssignAsync(cto, id, Alice, "inherit");
        await AssignAsync(cto, id, Alice, "none");

        Corp.ReadRecord(server, Alice).Projects.Should().ContainSingle().Which.Share.Should().Be("none");
    }

    [Fact]
    public async Task UnassigningWithTheFolderKeptLeavesNoInstruction()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);
        var id = await NewProjectAsync(cto);
        await AssignAsync(cto, id, Alice);

        (await UnassignAsync(cto, id, Alice, "?deleteFolder=false")).StatusCode.Should().Be(HttpStatusCode.NoContent);

        var record = Corp.ReadRecord(server, Alice);
        record.Projects.Should().BeEmpty();
        record.PendingFolderRemovals.Should().BeEmpty("nothing has to happen on their machine");
        Corp.Rows(server, OrgEventKinds.ProjectUnassigned).Should().ContainSingle()
            .Which.Detail.Should().Contain("stays with them");
    }

    [Fact]
    public async Task UnassigningWithTheFolderRemovedLeavesAnInstructionTheyCanAcknowledge()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);
        var id = await NewProjectAsync(cto);
        await AssignAsync(cto, id, Alice);

        await UnassignAsync(cto, id, Alice, "?deleteFolder=true");

        var pending = Corp.ReadRecord(server, Alice).PendingFolderRemovals.Should().ContainSingle().Subject;
        pending.ProjectId.Should().Be(id);
        pending.DeleteFolder.Should().BeTrue();
        Corp.Rows(server, OrgEventKinds.ProjectUnassigned).Should().ContainSingle()
            .Which.Detail.Should().Contain("to be removed");
    }

    [Fact]
    public async Task TheAckClearsExactlyOneInstructionAndIsIdempotent()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);
        var first = await NewProjectAsync(cto, "Atlas");
        var second = await NewProjectAsync(cto, "Borealis");
        await AssignAsync(cto, first, Alice);
        await AssignAsync(cto, second, Alice);
        await UnassignAsync(cto, first, Alice, "?deleteFolder=true");
        await UnassignAsync(cto, second, Alice, "?deleteFolder=true");

        var acked = await alice.PostAsync($"/api/org/members/me/pending-folder-removals/{first}/ack", null, Ct);
        var again = await alice.PostAsync($"/api/org/members/me/pending-folder-removals/{first}/ack", null, Ct);

        acked.StatusCode.Should().Be(HttpStatusCode.NoContent);
        again.StatusCode.Should().Be(HttpStatusCode.NoContent);
        Corp.ReadRecord(server, Alice).PendingFolderRemovals.Should().ContainSingle()
            .Which.ProjectId.Should().Be(second, "the other instruction is untouched");
    }

    [Fact]
    public async Task ADeveloperSeesOnlyTheProjectsTheyAreOn()
    {
        // A project's NAME is a fact about a customer engagement, and the list of who else exists is
        // not a developer's business.
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);
        using var bob = server.ClientFor(Bob);
        await Corp.SyncAsync(alice);
        await Corp.SyncAsync(bob);
        var mine = await NewProjectAsync(cto, "Mine");
        await NewProjectAsync(cto, "Theirs");
        await AssignAsync(cto, mine, Alice);
        await Corp.SetMemberAsync(cto, Alice, role: "dev");

        var seen = await ListAsync(alice);

        seen.EnumerateArray().Should().ContainSingle().Which.GetProperty("id").GetString().Should().Be(mine);
        (await ListAsync(bob)).GetArrayLength().Should().Be(2, "a member sees them all");
    }

    [Fact]
    public async Task ANonAdminChangesNothing()
    {
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);
        var id = await NewProjectAsync(cto);

        (await CreateAsync(alice, "Sneaky")).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await Corp.PutJsonAsync(alice, $"/api/org/projects/{id}", """{"name":"Sneaky"}""")).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await AssignAsync(alice, id, Alice)).StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await UnassignAsync(alice, id, Alice, "?deleteFolder=true")).StatusCode.Should().Be(HttpStatusCode.Forbidden);

        Corp.ReadRecord(server, Alice).Projects.Should().BeEmpty();
    }

    [Fact]
    public async Task PuttingSomebodyBackOnAProjectWithdrawsTheInstructionToDeleteTheirFolder()
    {
        // The order that deletes a folder somebody has just been given back: unassign with the folder
        // removed, change your mind, re-assign. The instruction is durable and their client carries it
        // out on its next cycle — by then against the folder it has just been told it owns.
        using var server = Corp.Server();
        using var cto = server.ClientFor(Corp.Cto);
        using var alice = server.ClientFor(Alice);
        await Corp.SyncAsync(alice);
        var id = await NewProjectAsync(cto, "Atlas");
        await AssignAsync(cto, id, Alice);
        await UnassignAsync(cto, id, Alice, "?deleteFolder=true");

        (await AssignAsync(cto, id, Alice)).StatusCode.Should().Be(HttpStatusCode.NoContent);

        var record = Corp.ReadRecord(server, Alice);
        record.Projects.Should().ContainSingle().Which.ProjectId.Should().Be(id);
        record.PendingFolderRemovals.Should().BeEmpty(
            "an assignment and an instruction to delete that project's folder cannot both be true");
    }
}
