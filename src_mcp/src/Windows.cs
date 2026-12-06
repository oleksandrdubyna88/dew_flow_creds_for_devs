using System.Text.Json;
using CredsBroker;

namespace CredsMcp;

/// <summary>
/// Finding a live CredsForDevs window, and reading from it.
/// </summary>
/// <remarks>
/// <para>Discovery is the CLI's, unchanged: every window writes an announcement, none of them is
/// trusted, and what decides is the unauthenticated health probe — the OS reissues port numbers,
/// so a freed port can belong to anything by the time we dial it. What differs here is only that
/// nothing is being performed: these are GET routes that raise no modal.</para>
/// <para><b>Every window, not the first one.</b> A person can have several open, and the entries
/// they opened to agents are per VAULT rather than per window — but a window serves the accounts
/// it has unlocked, so two windows can answer differently and both be right. Asking all of them
/// and merging by entry id is the only answer that does not depend on which window happened to
/// start last.</para>
/// </remarks>
internal static class Windows
{
    /// <summary>
    /// What reading one route from every live window found.
    /// </summary>
    /// <remarks>
    /// <para><b><c>RouteRefused</c> is not a detail.</b> A window that fails the health probe is
    /// gone, and skipping it in silence is right — it is not an error that a window closed
    /// between writing its announcement and this call. A window that PASSES the probe and then
    /// answers something other than 200 is a completely different fact: it is open, listening
    /// and ours, and it simply has no such route. Collapsing the two into "no body" is what let
    /// <c>creds_folders</c> report "No CredsForDevs window answered" for five releases while the
    /// window was answering everything else — the diagnosis sent people to reopen a window that
    /// was never closed.</para>
    /// </remarks>
    internal readonly record struct WindowRead(IReadOnlyList<string> Bodies, int RouteRefused);

    /// <summary>
    /// Read one route from every live window and hand back the raw bodies, newest window first.
    /// </summary>
    /// <remarks>
    /// Bodies rather than parsed objects: the caller knows what shape it asked for, and this
    /// stays the one place that knows how to find a window.
    /// </remarks>
    internal static Task<WindowRead> ReadAllAsync(BrokerContract contract, string route, CancellationToken ct = default) =>
        BrokerClient.BridgedEndpoint() is { } bridged
            ? ReadBridgedAsync(contract, bridged, route, ct)
            : ReadAllInAsync(contract, Endpoints.DirectoryHere(), route, ct);

    /// <summary>
    /// A host that reaches its broker through a forwarded socket (a Remote Bridge's note, or <c>CREDS_BROKER_SOCKET</c>) has no announcement
    /// folder: the bridge IS the one window (change 11.1, S1; cause D1 was the early return on an empty folder).
    /// </summary>
    private static async Task<WindowRead> ReadBridgedAsync(BrokerContract contract, Endpoint bridged, string route, CancellationToken ct)
    {
        using var client = BrokerClient.Create(contract);
        return await ReadFromAsync(client, [bridged], route, ct);
    }

    /// <summary>
    /// <see cref="ReadAllAsync"/> over an announcement folder the caller names — the seam a test points at a folder of its own.
    /// </summary>
    /// <remarks>
    /// Reads through <see cref="Endpoints.ReadLive"/>: a window whose process is provably gone is not dialled at all
    /// (PLAN_stale_endpoint_files_slow_every_refusal.md §4.3). The probe still decides about every other one.
    /// </remarks>
    internal static async Task<WindowRead> ReadAllInAsync(BrokerContract contract, string? directory, string route, CancellationToken ct)
    {
        var endpoints = Endpoints.ReadLive(directory);
        if (endpoints.Count == 0)
        {
            return new WindowRead([], 0);
        }

        using var client = BrokerClient.Create(contract);
        return await ReadFromAsync(client, endpoints, route, ct);
    }

    /// <summary>The read walk over endpoints already found — separate, like <see cref="PostToAsync"/>, so a test can point it at a stub.</summary>
    internal static async Task<WindowRead> ReadFromAsync(
        BrokerClient client, IReadOnlyList<Endpoint> endpoints, string route, CancellationToken ct)
    {
        var bodies = new List<string>();
        var refused = 0;
        foreach (var endpoint in endpoints)
        {
            var body = await ReadOneAsync(client, endpoint, route, () => refused++, ct);
            if (body is not null)
            {
                bodies.Add(body);
            }
        }
        return new WindowRead(bodies, refused);
    }

    private static async Task<string?> ReadOneAsync(
        BrokerClient client, Endpoint endpoint, string route, Action onRouteRefused, CancellationToken ct)
    {
        if (!await client.IsOurBrokerAsync(endpoint.Port, ct))
        {
            return null;
        }
        var reply = await client.GetAsync(endpoint.Port, route, ct);
        if (reply.Status == 200)
        {
            return reply.Body;
        }
        // The probe above already proved this port is ours, so this is our window declining the
        // route rather than a window that went away.
        onRouteRefused();
        return null;
    }

    /// <summary>How many windows announced themselves, live or not — for a diagnostic.</summary>
    internal static int Announced() => Endpoints.Read(Endpoints.DirectoryHere()).Count;

    /// <summary>The words for a host whose one window is its Remote Bridge, when that bridge did not answer (change 11.1, S1).</summary>
    internal const string BridgeDidNotAnswer =
        "This server reaches VS Code through a Remote Bridge, and the bridge did not accept the call: it was closed or reopened since this server learned of it. Ask the person to open the Remote Bridge to this server again in VS Code.";

    /// <summary>
    /// The hint of a "no window answered": on a bridged host, <see cref="BridgeDidNotAnswer"/>, because there "open VS Code" or "the id
    /// may be stale" sends the agent to the wrong cause; elsewhere, <paramref name="usual"/>.
    /// </summary>
    internal static string NoWindowHint(string usual) => BrokerClient.BridgedEndpoint() is null ? usual : BridgeDidNotAnswer;

    /// <summary>
    /// Post an action to whichever window serves this entry.
    /// </summary>
    /// <remarks>
    /// <para>The entry id came from a list that had already merged every window, so which window
    /// holds it is not something the caller knows — and cannot be, since a person can have two
    /// open with different accounts unlocked. Windows are tried newest-first and the first one
    /// that does not answer <c>not_found</c> is the answer; a 404 means "not mine", which is
    /// exactly what the broker says for an id it does not serve.</para>
    /// <para><b>Only "not found" falls through, and it is read from the CODE.</b> The status is
    /// not enough: <c>not_supported</c> rides on 404 as well, so a status check alone would treat
    /// "this kind of entry has no such action" as "not my entry", try every other window, and
    /// finally tell the person no window answered — which is both wrong and unactionable. Every
    /// other refusal is a real answer from the window that owns the entry, and asking the next
    /// window after one would raise a second consent modal for a call already decided.</para>
    /// </remarks>
    internal static Task<BrokerReply?> PostAsync(BrokerContract contract, string route, string json, CancellationToken ct = default, int? preferredWindow = null) =>
        BrokerClient.BridgedEndpoint() is { } bridged
            ? PostBridgedAsync(contract, bridged, route, json, ct)
            : PostInAsync(contract, Endpoints.DirectoryHere(), route, json, ct, preferredWindow);

    /// <summary>The post of a bridged host: the one window is the bridge (see <see cref="ReadBridgedAsync"/>).</summary>
    private static async Task<BrokerReply?> PostBridgedAsync(BrokerContract contract, Endpoint bridged, string route, string json, CancellationToken ct)
    {
        using var client = BrokerClient.Create(contract);
        return await PostToAsync(client, [bridged], route, json, ct);
    }

    /// <summary>
    /// <see cref="PostAsync"/> over a named announcement folder, through <see cref="Endpoints.ReadLive"/> like the read.
    /// <paramref name="preferredWindow"/> is the window that asked (PLAN_open_terminal_attaches_a_session.md S6): when a live
    /// announced window has that pid it is asked first and the rest follow in their order, otherwise the order is today's.
    /// Only a call that opens a session terminal passes one (<see cref="UseTools.WindowFor"/>). It is no permission: the window
    /// asked first still answers <c>not_found</c> for an entry it does not hold, and the walk goes on.
    /// </summary>
    internal static async Task<BrokerReply?> PostInAsync(
        BrokerContract contract, string? directory, string route, string json, CancellationToken ct, int? preferredWindow = null)
    {
        var endpoints = Endpoints.Preferred(Endpoints.ReadLive(directory), preferredWindow);
        if (endpoints.Count == 0)
        {
            return null;
        }

        using var client = BrokerClient.Create(contract);
        return await PostToAsync(client, endpoints, route, json, ct);
    }

    /// <summary>
    /// The walk itself, over endpoints already found — separate so a test can point it at a stub window without
    /// an announcement directory. <paramref name="ct"/> is the tool request's: a session that ends cancels the
    /// post, which closes its connection (plan §5.3).
    /// </summary>
    internal static async Task<BrokerReply?> PostToAsync(
        BrokerClient client, IReadOnlyList<Endpoint> endpoints, string route, string json, CancellationToken ct)
    {
        foreach (var endpoint in endpoints)
        {
            if (!await client.IsOurBrokerAsync(endpoint.Port, ct))
            {
                continue;
            }
            var reply = await client.PostAliasAsync(endpoint.Port, route, json, ct);
            if (!MeansNotMine(reply))
            {
                return reply;
            }
        }
        return null;
    }

    /// <summary>Does this reply mean "that entry is not mine", as opposed to any other refusal?</summary>
    internal static bool MeansNotMine(BrokerReply reply) =>
        reply.Status != 200 && ErrorCodeOf(reply.Body) == "not_found";

    /// <summary>The error code in a refusal, or empty when the body is not one we can read.</summary>
    internal static string ErrorCodeOf(string body)
    {
        var envelope = Parse(body, McpJsonContext.Default.BrokerErrorEnvelope);
        return envelope?.Error?.Code ?? string.Empty;
    }

    /// <summary>
    /// A body this build cannot read is skipped, never thrown over.
    /// </summary>
    /// <remarks>
    /// A window running a newer extension can answer with a shape this binary does not know. One
    /// unreadable window must not take the others down with it — an agent asking what it may use
    /// deserves the answer from the windows that could answer.
    /// </remarks>
    internal static T? Parse<T>(string body, System.Text.Json.Serialization.Metadata.JsonTypeInfo<T> shape)
        where T : class
    {
        try
        {
            return JsonSerializer.Deserialize(body, shape);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
