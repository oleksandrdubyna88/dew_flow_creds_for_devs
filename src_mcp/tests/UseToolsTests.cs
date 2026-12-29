using System.Text.Json;
using CredsBroker;
using CredsMcp;
using FluentAssertions;

namespace CredsMcp.Tests;

/// <summary>
/// The catalog an agent reads before it decides what to do.
/// </summary>
/// <remarks>
/// <para>A tool description is not documentation: it is the only thing a model sees before
/// choosing whether to call, and the two facts that change its behaviour most are that a human
/// will be asked and that a secret is not obtainable. A model that does not know the first writes
/// a plan that batches twenty calls; one that does not know the second spends a turn asking for a
/// password. So the descriptions are asserted rather than assumed.</para>
/// <para>The wire itself is covered end to end by `scripts/creds-mcp-itest.cjs`, which drives the
/// real binary against a real broker through a real consent modal.</para>
/// </remarks>
public sealed class UseToolsTests
{
    [Fact]
    public void Every_action_is_a_verb_the_broker_already_routes()
    {
        // The actions are the broker's vocabulary, not a second one invented here. A name that is
        // in no route would 404 at the far end, and the person would be told the entry is gone.
        // `McpActions` and not `Routes`: the CLI's verb table has no `rotate`.
        var known = (BrokerContract.Current.McpActions ?? []).ToHashSet(StringComparer.Ordinal);

        foreach (var tool in UseTools.All.Where(t => !t.OwnRoute))
        {
            known.Should().Contain(tool.Action, $"{tool.Name} posts {tool.Action}");
        }
    }

    [Fact]
    public void A_rotation_held_for_the_PIN_is_explained_so_the_agent_does_not_retry_it()
    {
        // The extension answers `stored: "quarantined"` when the entry was protected while the statement ran:
        // the far side changed and the value waits on the person's machine. An agent that has never been told
        // what that word means reads it as a failure, and a retry rotates the password a second time.
        var rotate = Named("creds_rotate").Description;
        rotate.Should().Contain("stored: \"quarantined\"");
        rotate.Should().Contain("Do not retry");
    }

    private static readonly CallerRecord Caller = new("Claude Code 2.1.268", "98bf9f23", "coffeebar-d6", "CoffeeBar");

    private static string[] Keys(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return [.. doc.RootElement.EnumerateObject().Select(p => p.Name)];
    }

    // ---- T11: the body carries the caller, and still ONLY the named fields ----------------------

    [Fact]
    public void A_use_body_is_the_entry_the_one_extra_field_and_the_caller_and_nothing_else()
    {
        var body = UseTools.Body(BrokerContract.Current, Caller, "e-1", "command", "uname -a");

        Keys(body).Should().Equal("entry", "command", "caller");
        using var doc = JsonDocument.Parse(body);
        doc.RootElement.GetProperty("caller").EnumerateObject().Select(p => p.Name).Should().Equal(BrokerContract.Current.Caller!.Fields, "the field list is the contract's, never retyped here");
        doc.RootElement.GetProperty("caller").GetProperty("agent").GetString().Should().Be("Claude Code 2.1.268");
        doc.RootElement.GetProperty("caller").GetProperty("session").GetString().Should().Be("98bf9f23");
    }

    [Fact]
    public void A_rotate_body_carries_its_named_fields_and_the_caller_and_nothing_else()
    {
        var body = UseTools.RotateBody(BrokerContract.Current, Caller, "e-1", "ALTER USER app IDENTIFIED BY '{{creds:new}}'", "passphrase", [("words", "5"), ("separator", "")]);

        Keys(body).Should().Equal("entry", "statement", "secretKind", "words", "separator", "caller");
    }

    [Fact]
    public void A_create_body_carries_its_named_fields_and_the_caller_and_nothing_else()
    {
        var body = UseTools.CreateBody(BrokerContract.Current, Caller, "app-03", "ssh", null, "k", null, "app-03.internal", null, 22, null, null);

        Keys(body).Should().Equal("name", "kind", "secret", "host", "port", "caller");
    }

    private static UseTools.UseTool Named(string name) =>
        UseTools.All.Single(t => t.Name == name);
}

/// <summary>The kind's own fields ride in the create body as the OBJECT they are, under `fields`.</summary>
public sealed class CreateFieldsTests
{
    private static readonly CallerRecord Caller = new("Claude Code 2.1.268", "98bf9f23", "coffeebar-d6", "CoffeeBar");

    [Fact]
    public void The_fields_object_travels_as_an_object_not_a_string_and_only_when_given()
    {
        var fields = System.Text.Json.Nodes.JsonNode.Parse("""{ "command": "pwsh", "args": [ { "value": "-File" } ] }""")!.AsObject();

        var body = UseTools.CreateBody(BrokerContract.Current, Caller, "quota", "terminal", null, null, null, null, null, null, null, fields);
        var without = UseTools.CreateBody(BrokerContract.Current, CallerRecord.Empty, "quota", "terminal", null, null, null, null, null, null, null, null);

        using var doc = JsonDocument.Parse(body);
        doc.RootElement.EnumerateObject().Select(p => p.Name).Should().Equal("name", "kind", "fields", "caller");
        doc.RootElement.GetProperty("fields").ValueKind.Should().Be(JsonValueKind.Object);
        doc.RootElement.GetProperty("fields").GetProperty("command").GetString().Should().Be("pwsh");
        doc.RootElement.GetProperty("fields").GetProperty("args")[0].GetProperty("value").GetString().Should().Be("-File");
        without.Should().Be("""{"name":"quota","kind":"terminal"}""", "an old window meets exactly the wire it always met");
    }
}
