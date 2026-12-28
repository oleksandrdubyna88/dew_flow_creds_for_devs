using System.Text.Json.Nodes;
using Microsoft.Extensions.AI;

namespace CredsMcp;

/// <summary>
/// What <c>tools/list</c> says of <c>start</c> (PLAN_session_start_login_shell.md D6).
/// </summary>
/// <remarks>
/// The parameter is a raw JSON node, so that <see cref="SessionRule"/> refuses a wrong shape in the window's own words instead of a
/// binder's. A raw node has no shape of its own in the schema, so a client could not tell which fields this build knows before calling.
/// The fields are written here, onto the node the SDK made.
/// </remarks>
internal static class StartSchema
{
    private const string IdPattern = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";

    private const string NamePattern = "^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$";

    internal static readonly AIJsonSchemaCreateOptions Options = new()
    {
        // The SDK builds the schema of each parameter on its own, so the path is empty at its root; `start` is the one JSON node among
        // the parameters of the tool these options are given to.
        TransformSchemaNode = static (context, node) => context.Path.IsEmpty && context.TypeInfo.Type == typeof(JsonNode) ? Start() : node,
    };

    private static JsonObject Start() => new()
    {
        ["type"] = new JsonArray("object", "null"),
        ["description"] = "What a NEW tmux session runs; needs `session`, never with attach-only.",
        ["properties"] = new JsonObject
        {
            ["program"] = new JsonObject { ["type"] = "string", ["enum"] = new JsonArray("claude") },
            ["resume"] = Text("The id of the conversation to resume.", IdPattern),
            ["folder"] = Text("An absolute path on the host to start in.", "^/[A-Za-z0-9 ._+@/-]{0,1023}$"),
            ["name"] = Text("The name Claude Code shows for the conversation (--name); allowed with resume.", NamePattern),
            ["sessionId"] = Text("The id a new conversation gets (--session-id); not together with resume.", IdPattern),
            ["resumeIfSaved"] = new JsonObject { ["type"] = "boolean", ["description"] = "With sessionId: resume that conversation when it was saved, else start a new one with that id." },
        },
        ["required"] = new JsonArray("program"),
        ["additionalProperties"] = false,
        ["default"] = null,
    };

    private static JsonObject Text(string description, string pattern) =>
        new() { ["type"] = "string", ["description"] = description, ["pattern"] = pattern };
}
