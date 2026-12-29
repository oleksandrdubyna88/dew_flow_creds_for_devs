using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using CredsBroker;

namespace CredsMcp;

/// <summary>
/// One road in for every body this binary posts: the named fields, then the caller label under
/// the contract's field name — and nothing else.
/// </summary>
/// <remarks>
/// <para>The no-escalation rule on this side is structural — a model cannot add a key to a body it
/// does not compose — and it holds only while every body is exactly its named fields plus this one
/// label. So the label is attached HERE, once, rather than by each builder: a builder that forgot
/// it would merely send an older wire, and a builder that attached it differently could not exist.</para>
/// <para>A <c>Dictionary&lt;string, JsonNode&gt;</c> rather than the <c>Dictionary&lt;string, string&gt;</c>
/// the bodies used to be, because a dictionary of strings cannot hold the nested object the contract
/// describes. Measured before it was written (2026-09-12): with reflection off and
/// <c>PublishAot</c> on, the source-generated context publishes it with zero trim warnings and the
/// published binary serialises a nested object at run time — the plan records the probe.</para>
/// </remarks>
internal static class Bodies
{
    internal static string Compose(IEnumerable<KeyValuePair<string, string>> fields, CallerRecord caller, BrokerContract contract) =>
        Compose(fields.Select(pair => new KeyValuePair<string, JsonNode>(pair.Key, JsonValue.Create(pair.Value))), caller, contract);

    /// <summary>
    /// The same road for a body that carries a nested object — the create call's `fields`, which is
    /// the kind's own JSON shape and cannot be a string without the window parsing it twice.
    /// </summary>
    internal static string Compose(IEnumerable<KeyValuePair<string, JsonNode>> fields, CallerRecord caller, BrokerContract contract) =>
        Compose(fields, caller, contract, McpJsonContext.Default);

    /// <summary>
    /// The same road for a body of megabytes of base64: nothing in it is escaped that JSON itself does not need escaped. The default encoder
    /// is for text that may land in a web page; this goes to a JSON parser.
    /// </summary>
    internal static string ComposePlain(IEnumerable<KeyValuePair<string, JsonNode>> fields, CallerRecord caller, BrokerContract contract) =>
        Compose(fields, caller, contract, Plain);

    private static readonly McpJsonContext Plain = new(new JsonSerializerOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping });

    private static string Compose(IEnumerable<KeyValuePair<string, JsonNode>> fields, CallerRecord caller, BrokerContract contract, McpJsonContext json)
    {
        var body = new Dictionary<string, JsonNode>();
        foreach (var (key, value) in fields)
        {
            body[key] = value;
        }

        // An empty record sends no field at all, so an old window meets exactly the wire it always
        // met and a new one says "An agent" — deliberately, rather than rendering five blanks.
        if (!caller.IsEmpty)
        {
            body[contract.CallerField()] = CallerIdentity.ToJson(caller);
        }

        return JsonSerializer.Serialize(body, json.DictionaryStringJsonNode);
    }
}
