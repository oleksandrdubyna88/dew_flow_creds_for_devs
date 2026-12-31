using System.Text.Json;
using System.Text.Json.Nodes;
using ModelContextProtocol.Server;

namespace CredsMcp;

/// <summary>
/// What <c>tools/list</c> says of <c>start</c> (PLAN_session_start_login_shell.md D6).
/// </summary>
/// <remarks>
/// The parameter is a raw JSON node, so that <see cref="SessionRule"/> refuses a wrong shape in the window's own words instead of a
/// binder's. A raw node has no shape of its own in the schema, so a client could not tell which fields this build knows before calling.
/// The fields are written here, over the property `start` of the schema the SDK made: their names are <see cref="SessionRule.Keys"/>, so
/// the schema cannot offer another set than the rule takes.
/// </remarks>
internal static class StartSchema
{
    private const string IdPattern = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";

    /// <summary>The terminal tool with the fields of `start` declared; every other tool as it came.</summary>
    internal static McpServerTool Declare(string action, McpServerTool tool)
    {
        if (action == "terminal")
        {
            tool.ProtocolTool.InputSchema = WithStart(tool.ProtocolTool.InputSchema);
        }

        return tool;
    }

    private static JsonElement WithStart(JsonElement schema)
    {
        var root = JsonNode.Parse(schema.GetRawText())!.AsObject();
        root["properties"]!.AsObject()["start"] = Start();
        using var document = JsonDocument.Parse(root.ToJsonString());
        return document.RootElement.Clone();
    }

    private static JsonObject Start() => new()
    {
        ["type"] = new JsonArray("object", "null"),
        ["description"] = "What a NEW tmux session runs; needs `session`, never with attach-only.",
        ["properties"] = new JsonObject(SessionRule.Keys.Select(key => KeyValuePair.Create(key, (JsonNode?)Field(key)))),
        ["required"] = new JsonArray(SessionRule.Keys[0]),
        ["additionalProperties"] = false,
        ["default"] = null,
    };

    /// <summary>One field of `start`. A key the rule gains and this does not know fails the tool list at once, and so every test of it.</summary>
    private static JsonObject Field(string key) => key switch
    {
        "program" => new() { ["type"] = "string", ["enum"] = new JsonArray(SessionRule.ClaudeProgram) },
        "resume" => Text("The id of the conversation to resume.", IdPattern),
        "folder" => Text("An absolute path on the host to start in.", $"^/[A-Za-z0-9 ._+@/-]{{0,{SessionRule.FolderMax - 1}}}$"),
        "name" => Text("The name Claude Code shows for the conversation (--name); allowed with resume.", $"^[A-Za-z0-9_][A-Za-z0-9_-]{{0,{SessionRule.NameMax - 1}}}$"),
        "sessionId" => Text("The id a new conversation gets (--session-id); not together with resume.", IdPattern),
        "resumeIfSaved" => new() { ["type"] = "boolean", ["description"] = "With sessionId: resume that conversation when it was saved, else start a new one with that id." },
        "greet" => new() { ["type"] = "boolean", ["description"] = "With sessionId: a NEW conversation is started with the fixed first message Hello, so Claude Code saves it once it has read that message; a resumed one never gets it." },
        "stayOpen" => new() { ["type"] = "boolean", ["description"] = "With resume: when Claude Code does not end normally, say so and keep a shell open in the same folder; a new conversation is never started." },
        _ => throw new InvalidOperationException($"The schema of start has no words for the field {key}."),
    };

    private static JsonObject Text(string description, string pattern) =>
        new() { ["type"] = "string", ["description"] = description, ["pattern"] = pattern };
}
