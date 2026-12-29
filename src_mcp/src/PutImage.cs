using System.Text.Json;
using System.Text.Json.Nodes;
using CredsBroker;

namespace CredsMcp;

/// <summary>
/// <c>creds_put_image</c>: one image, stored on the host of an SSH entry for a tmux session (issue #515).
/// </summary>
/// <remarks>
/// <para>The one call with a body of megabytes, and that is why it has a walk of its own. A window older than the tool
/// reads 64 KiB and then cuts the connection, so each window is asked <c>GET /v1/mcp/put-image</c> first and is sent the
/// image only when it answers.</para>
/// <para>What is checked here saves a pointless upload; the window checks all of it again, and it alone knows the entry's
/// address. No argument of the call is logged, and no sentence repeats one.</para>
/// </remarks>
internal static class PutImage
{
    /// <summary>What the client sent.</summary>
    internal sealed record Call(string Entry, string Session, string Destination, int Port, string Format, string Data);

    internal const string BadAddress =
        "destination must be \"user@host\" from the user and host creds_list gives (the host alone when the entry has no user), and port must be a number from 1 to 65535.";

    internal const string Bridged = "creds_put_image does not work through a Remote Bridge. Nothing was sent.";

    internal const string Older =
        "No open window that knows creds_put_image has that entry, and at least one open window has a CredsForDevs that is older than the tool. Nothing was sent to it.";

    internal const string Smaller = "The open window takes only smaller images or other formats than this one. Nothing was sent to it.";

    internal const string Cut =
        "The connection to the window was cut, or it did not answer in time. It is not known whether the image was stored.";

    internal const string NotConfirmed = "The window did not confirm that it stored the image.";

    private const string UpdateHint = "Ask the person to update the CredsForDevs extension in VS Code, reload every window, and then call again.";

    private const string Tell = "Tell the person what you were trying to do; the window's own log has the detail.";

    internal static Task<string> InvokeAsync(BrokerContract contract, UseTools.UseTool tool, CallerRecord caller, Call call, int? window, CancellationToken ct) =>
        Refusal(contract, call) is { } refusal
            ? Task.FromResult(UseTools.Failure(refusal, "Nothing was sent. Fix it and call again."))
            : PostInAsync(contract, Endpoints.DirectoryHere(), contract.McpUseRoute(tool.Action), Body(contract, caller, call), call, window, ct);

    /// <summary>What is wrong with the call as it stands, or null. The bridge is asked last: a bad call is a bad call everywhere.</summary>
    internal static string? Refusal(BrokerContract contract, Call call) =>
        PlaceRefusal(call) ?? ImageRefusal(contract.PutImageLimits(), call) ?? (BrokerClient.BridgedEndpoint() is null ? null : Bridged);

    private static string? PlaceRefusal(Call call)
    {
        if (string.IsNullOrWhiteSpace(call.Entry))
        {
            return "No entry id was given.";
        }

        if (!SessionRule.IsName(call.Session))
        {
            return SessionRule.BadName;
        }

        return string.IsNullOrWhiteSpace(call.Destination) || call.Port is < 1 or > 65_535 ? BadAddress : null;
    }

    private static string? ImageRefusal(PutImageContract limits, Call call)
    {
        if (!limits.Formats.Contains(call.Format, StringComparer.Ordinal))
        {
            return $"format must be one of: {string.Join(", ", limits.Formats)}.";
        }

        return IsImageData(call.Data, limits.MaxBytes)
            ? null
            : $"data must be the plain base64 of an image of at most {limits.MaxBytes} bytes.";
    }

    /// <summary>Plain base64 (no line breaks, nothing beside it) of 1 to <paramref name="maxBytes"/> bytes: text that decodes and encodes back to itself.</summary>
    private static bool IsImageData(string? data, int maxBytes)
    {
        if (string.IsNullOrEmpty(data) || data.Length > (maxBytes + 2) / 3 * 4)
        {
            return false;
        }

        var bytes = new byte[data.Length];
        return Convert.TryFromBase64String(data, bytes, out var length)
            && length is > 0 && length <= maxBytes
            && Convert.ToBase64String(bytes, 0, length) == data;
    }

    /// <summary>The body, field by field, the base64 as it is: the default encoder writes every "+" of it as six characters, and the window's limit counts characters.</summary>
    internal static string Body(BrokerContract contract, CallerRecord caller, Call call) =>
        Bodies.ComposePlain(
            [
                new("entry", JsonValue.Create(call.Entry)),
                new("session", JsonValue.Create(call.Session)),
                new("destination", JsonValue.Create(call.Destination)),
                new("port", JsonValue.Create(call.Port)),
                new("format", JsonValue.Create(call.Format)),
                new("data", JsonValue.Create(call.Data)),
            ],
            caller,
            contract);

    /// <summary>The post over a named announcement folder: the seam a test points at a folder of its own.</summary>
    internal static async Task<string> PostInAsync(
        BrokerContract contract, string? directory, string route, string body, Call call, int? window, CancellationToken ct)
    {
        var endpoints = Endpoints.Preferred(Endpoints.ReadLive(directory), window);
        using var client = BrokerClient.Create(contract);
        var seen = new HashSet<Probe>();
        foreach (var endpoint in endpoints)
        {
            if (!await client.IsOurBrokerAsync(endpoint.Port, ct))
            {
                continue;
            }

            var probe = await ProbeAsync(client, contract, endpoint, call, ct);
            seen.Add(probe);
            if (probe != Probe.Takes)
            {
                continue;
            }

            var reply = await TryPostAsync(client, endpoint, route, body, ct);
            if (reply is null || !Windows.MeansNotMine(reply))
            {
                return Answer(reply, call);
            }
        }

        return NothingSent(seen);
    }

    /// <summary>What a window said to the question before the upload. Only <see cref="Takes"/> is sent the image.</summary>
    private enum Probe
    {
        Takes,
        Older,
        Smaller,
        Gone,
    }

    private static string NothingSent(HashSet<Probe> seen)
    {
        if (seen.Contains(Probe.Older))
        {
            return UseTools.Failure(Older, UpdateHint);
        }

        return seen.Contains(Probe.Smaller) ? UseTools.Failure(Smaller, UpdateHint) : UseTools.NoWindowFailure();
    }

    private static async Task<Probe> ProbeAsync(BrokerClient client, BrokerContract contract, Endpoint endpoint, Call call, CancellationToken ct)
    {
        try
        {
            var reply = await client.GetAsync(endpoint.Port, contract.ReadRoute("mcpPutImage", "/v1/mcp/put-image"), ct);
            return reply.Status == 200 ? Fits(reply.Body, call) : Probe.Older;
        }
        catch (Exception e) when (IsLostConnection(e, ct))
        {
            return Probe.Gone;
        }
    }

    /// <summary>The window's own limits, not the ones this program was built with: the two are released apart.</summary>
    private static Probe Fits(string body, Call call) =>
        ObjectOf(body) is { } limits
        && NumberOf(limits, "maxBytes") >= LengthOf(call.Data)
        && limits["formats"] is JsonArray formats
        && formats.Any(format => format is JsonValue value && value.TryGetValue<string>(out var name) && name == call.Format)
            ? Probe.Takes
            : Probe.Smaller;

    /// <summary>How many bytes canonical base64 holds.</summary>
    private static int LengthOf(string data) => (data.Length / 4 * 3) - data.AsSpan().Count('=');

    /// <summary>The one upload, or null when it was cut: another window is not tried then, because this one may have stored the image.</summary>
    private static async Task<BrokerReply?> TryPostAsync(BrokerClient client, Endpoint endpoint, string route, string body, CancellationToken ct)
    {
        try
        {
            return await client.PostAliasAsync(endpoint.Port, route, body, ct);
        }
        catch (Exception e) when (IsLostConnection(e, ct))
        {
            return null;
        }
    }

    /// <summary>The window's end of it, and not the caller's: a call the client cancelled is cancelled and not answered.</summary>
    private static bool IsLostConnection(Exception e, CancellationToken ct) =>
        e is HttpRequestException or IOException or OperationCanceledException && !ct.IsCancellationRequested;

    internal static string Answer(BrokerReply? reply, Call call)
    {
        if (reply is null)
        {
            return UseTools.Failure(Cut, Tell);
        }

        if (reply.Status != 200)
        {
            return UseTools.Refused(reply);
        }

        return IsReceipt(reply.Body, call) ? reply.Body : UseTools.Failure(NotConfirmed, Tell);
    }

    /// <summary>Whether this is the receipt of THIS image: the place the caller named, its size, and a path.</summary>
    private static bool IsReceipt(string body, Call call) =>
        ObjectOf(body) is { } answer
        && answer["stored"]?.GetValueKind() == JsonValueKind.True
        && TextOf(answer, "session") == call.Session
        && TextOf(answer, "destination") == call.Destination
        && NumberOf(answer, "port") == call.Port
        && NumberOf(answer, "bytes") == LengthOf(call.Data)
        && TextOf(answer, "path") is { Length: > 1 } path && path[0] == '/';

    private static JsonObject? ObjectOf(string body)
    {
        try
        {
            return JsonNode.Parse(body) as JsonObject;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string? TextOf(JsonObject from, string name) =>
        from[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static int? NumberOf(JsonObject from, string name) =>
        from[name] is JsonValue value && value.TryGetValue<int>(out var number) ? number : null;
}
