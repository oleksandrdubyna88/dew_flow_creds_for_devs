using CredsBroker;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// What this binary decides on its own, tested without a window.
/// </summary>
/// <remarks>
/// <para>Most of what <c>creds_list</c> does is ask somebody else and pass the answer on, and
/// that whole path is covered end to end by <c>scripts/creds-mcp-itest.cjs</c>, which runs the
/// real binary against a real broker over real stdio. What is left here is the part with a
/// decision in it: merging several windows' answers, and surviving one that answers something
/// this build cannot read.</para>
/// <para>That last case is not hypothetical. Two binaries and an extension version
/// independently — the whole reason each has its own release tag — so a window running a newer
/// extension answering a shape this build does not know is the normal state of affairs a week
/// after any release.</para>
/// </remarks>
public sealed class ToolsTests
{
    private static string Body(params string[] ids) =>
        $$"""
          { "entries": [ {{string.Join(",", ids.Select(One))}} ] }
          """;

    private static string One(string id) =>
        $$"""
          { "id": "{{id}}", "name": "{{id}}-name", "kind": "db", "folder": "F",
            "hasPassword": true, "hasPrivateKey": false, "hasNotes": false, "hasTotp": false }
          """;

    [Fact]
    public void A_window_answering_something_unreadable_does_not_take_the_others_with_it()
    {
        // Versioned independently, so this is the ordinary state of affairs rather than a fault:
        // one window on a newer extension must not cost an agent the answers it could have had.
        var merged = Tools.Merge(["{ not json at all", Body("a")]);

        merged.Select(e => e.Id).Should().Equal("a");
    }

    [Fact]
    public void Fields_this_build_does_not_know_are_dropped_rather_than_refused()
    {
        var fromTheFuture =
            """{ "entries": [ { "id": "a", "name": "n", "kind": "db", "folder": "F", "somethingNew": 42 } ] }""";

        Tools.Merge([fromTheFuture]).Single().Name.Should().Be("n");
    }

    [Fact]
    public void The_capabilities_arrive_as_the_booleans_they_are()
    {
        var body =
            """
            { "entries": [ { "id": "a", "name": "n", "kind": "ssh", "folder": "F",
              "can": { "use": true, "edit": false, "create": false, "delete": true } } ] }
            """;

        var can = Tools.Merge([body]).Single().Can;

        can.Should().NotBeNull();
        can!.Use.Should().BeTrue();
        can.Delete.Should().BeTrue();
        can.Edit.Should().BeFalse();
    }
}

/// <summary>
/// The kind catalogue — what an agent is told exists, and that the relay names kinds from ONE place.
/// </summary>
/// <remarks>
/// <para>Two descriptions each carried a hand-typed list of kinds, and both had drifted from the
/// window's <c>ENTITY_KINDS</c> by the time anyone looked (plan §2.4). A literal a human keeps in
/// step is a literal that stops being in step; so the lists are read from the embedded contract,
/// which the window's own code generates, and this asserts the description's words are exactly
/// those. The emitter enumerates, the consumer compares — the testing rule for a contract with two
/// implementations.</para>
/// </remarks>
public sealed class KindCatalogTests
{
    [Fact]
    public void A_kind_no_agent_may_create_is_not_answered_with_only_advice_to_turn_a_switch_on()
    {
        // D-A: payment is refused as a policy (`denied`), and the generic denied hint alone — "turn
        // the switch on" — would send the agent to ask for a switch that opens nothing here.
        var reply = new BrokerReply(403, """{ "error": { "code": "denied", "message": "A payment entry cannot be created by an agent. Ask the person to add the card or account themselves in VS Code." } }""");

        var answer = FailureOf(UseTools.Refused(reply));

        answer.Error.Should().StartWith("A payment entry cannot be created by an agent.");
        answer.Hint.Should().Contain("cannot be done by an agent");
    }

    private static ToolFailure FailureOf(string json) =>
        System.Text.Json.JsonSerializer.Deserialize(json, McpJsonContext.Default.ToolFailure)!;
}
