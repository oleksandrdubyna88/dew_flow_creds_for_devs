using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

namespace CredsBroker;

/// <summary>The broker's answer: the HTTP status, and the raw body for the verb to interpret.</summary>
public sealed record BrokerReply(int Status, string Body);

/// <summary>
/// Talks to the broker in a VS Code window over its loopback port.
/// </summary>
/// <remarks>
/// <para><b>The health probe is not decoration.</b> A closed window frees its port and the OS
/// hands port numbers out again, so without checking that the port still belongs to a
/// CredsForDevs broker, this bearer token would be posted to whatever unrelated process
/// inherited the number. The probe is unauthenticated precisely so it can happen BEFORE the
/// token leaves this process.</para>
/// <para>Loopback only, and that is the whole of the network story: nothing here can reach
/// another machine, and the socket transport the broker also listens on is reached by the WSL
/// bridge rather than by this path.</para>
/// </remarks>
public sealed class BrokerClient : IDisposable
{
    private readonly BrokerContract contract;
    private readonly HttpClient http;

    /// <summary>A bridged client's listener port: every request names it in <c>Host</c>, whatever port the caller passed (change 11.1, S1).</summary>
    private int? bridgePort;

    /// <summary>
    /// Private: <see cref="Create(BrokerContract, string?)"/> owns the handler, and with it how every probe connects.
    /// </summary>
    /// <remarks>
    /// It was a public primary constructor taking any <see cref="HttpClient"/>, which let a caller build a client whose
    /// probes skip <see cref="LoopbackConnect"/> and pay ~2 s per closed window again (code round, 2026-10-11).
    /// </remarks>
    private BrokerClient(BrokerContract contract, HttpClient http)
    {
        this.contract = contract;
        this.http = http;
    }

    private static readonly TimeSpan HealthTimeout = TimeSpan.FromSeconds(2);

    /// <summary>Comfortably past the broker's own ceiling, so its clean answer arrives first.</summary>
    private static readonly TimeSpan CallTimeout = TimeSpan.FromMinutes(10);

    /// <summary>
    /// Set on a Remote-SSH host by the bridge: the forwarded unix socket to speak through.
    /// </summary>
    /// <remarks>
    /// On that host there is no loopback port to dial — the broker is on somebody's laptop at the
    /// other end of an <c>ssh -R</c>. The token's port half is simply unused there; the secret
    /// half still authorizes, and the consent modal still appears on the laptop.
    /// </remarks>
    public const string SocketVariable = "CREDS_BROKER_SOCKET";

    public static string? SocketPath() =>
        Environment.GetEnvironmentVariable(SocketVariable) is { Length: > 0 } p ? p : null;

    /// <summary>
    /// The client for here: the socket <see cref="SocketVariable"/> names when it is set (the old road), else this login's Remote Bridge
    /// note when there is one (<see cref="ForBridge"/>), else the loopback port.
    /// </summary>
    public static BrokerClient Create(BrokerContract contract) =>
        SocketPath() is { } socket ? Create(contract, socket)
        : BridgeNotes.Here() is { } note ? ForBridge(contract, note)
        : Create(contract, (string?)null);

    /// <summary>
    /// A client of a Remote Bridge (change 11.1, S1): the note's forwarded socket, the listener's key on every request, and the
    /// listener's port in every <c>Host</c>, so the bridge door admits it (cause D2: a client that said port 1 was refused).
    /// </summary>
    public static BrokerClient ForBridge(BrokerContract contract, BridgeNote note)
    {
        var client = Create(contract, note.Socket);
        client.http.DefaultRequestHeaders.Add(BridgeNotes.KeyHeader, note.Key);
        client.bridgePort = note.Port;
        return client;
    }

    /// <summary>
    /// The one endpoint of a host that reaches its broker through a forwarded socket, or <c>null</c> where windows announce themselves:
    /// the socket <see cref="SocketVariable"/> names (port 1, the old road), or this login's bridge note (its listener's port).
    /// </summary>
    public static Endpoint? BridgedEndpoint() =>
        SocketPath() is { } socket ? new Endpoint(0, 1, socket, string.Empty)
        : BridgeNotes.Here() is { } note ? new Endpoint(0, note.Port, note.Socket, string.Empty)
        : null;

    public static BrokerClient Create(BrokerContract contract, string? socketPath)
    {
        var handler = new SocketsHttpHandler();
        if (socketPath is not null)
        {
            // Every request goes to the socket regardless of the URL's authority, so the rest of
            // this class composes the same `http://127.0.0.1:<port>/…` it always did and nothing
            // downstream needs to know which transport it is on.
            handler.ConnectCallback = async (_, token) =>
            {
                var socket = new System.Net.Sockets.Socket(
                    System.Net.Sockets.AddressFamily.Unix,
                    System.Net.Sockets.SocketType.Stream,
                    System.Net.Sockets.ProtocolType.Unspecified);
                await socket.ConnectAsync(new System.Net.Sockets.UnixDomainSocketEndPoint(socketPath), token);
                return new System.Net.Sockets.NetworkStream(socket, ownsSocket: true);
            };
        }
        else
        {
            // The loopback port: refused at once when nobody listens, instead of after Windows' SYN retries —
            // the ~2 s per closed window that made a walk over stale announcements take a minute (LoopbackConnect).
            handler.ConnectCallback = LoopbackConnect.ConnectAsync;
        }

        return new BrokerClient(contract, new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan });
    }

    /// <summary>Whether a CredsForDevs broker is still listening on this port.</summary>
    /// <remarks>
    /// A probe that times out is a window that is not there (<c>false</c>); a probe the CALLER cancelled is not
    /// an answer about the window at all, so it propagates rather than read as "not ours" — a session that is
    /// over must stop, not walk on to the next window.
    /// </remarks>
    public async Task<bool> IsOurBrokerAsync(int port, CancellationToken ct = default)
    {
        try
        {
            using var cts = Bounded(HealthTimeout, ct);
            using var response = await http.GetAsync(Url(port, contract.Health.Path), cts.Token);
            if (!response.IsSuccessStatusCode)
            {
                return false;
            }

            var json = await response.Content.ReadAsStringAsync(cts.Token);
            var health = JsonSerializer.Deserialize(json, BrokerJsonContext.Default.HealthResponse);
            return health?.Service == contract.Service;
        }
        catch (Exception e) when ((e is HttpRequestException or TaskCanceledException or JsonException) && !ct.IsCancellationRequested)
        {
            return false;
        }
    }

    public async Task<BrokerReply> PostAsync(GrantToken token, string route, string requestJson, CancellationToken ct = default)
    {
        if (TooLong(requestJson) is { } refused)
        {
            return refused;
        }

        using var cts = Bounded(CallTimeout, ct);
        using var request = new HttpRequestMessage(HttpMethod.Post, Url(token.Port, route))
        {
            Content = new StringContent(requestJson, Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Secret);

        using var response = await http.SendAsync(request, cts.Token);
        var body = await response.Content.ReadAsStringAsync(cts.Token);
        return new BrokerReply((int)response.StatusCode, body);
    }

    /// <summary>
    /// An alias call: no <c>Authorization</c> header, because there is no token to send.
    /// </summary>
    /// <remarks>
    /// The absence of the header is the whole difference, and it is why the route is a separate
    /// prefix rather than the same one with an optional field: a reader of either side can tell
    /// at a glance which calls carry a copied secret and which lean on the consent modal.
    /// </remarks>
    public async Task<BrokerReply> PostAliasAsync(int port, string route, string requestJson, CancellationToken ct = default) =>
        TooLong(requestJson) ?? await SendAliasAsync(port, route, requestJson, ct);

    /// <summary>
    /// The same post with no limit of this client's: only the image upload, whose route reads megabytes and whose window was
    /// asked for its limits first.
    /// </summary>
    public Task<BrokerReply> PostImageAsync(int port, string route, string requestJson, CancellationToken ct = default) =>
        SendAliasAsync(port, route, requestJson, ct);

    private async Task<BrokerReply> SendAliasAsync(int port, string route, string requestJson, CancellationToken ct)
    {
        using var cts = Bounded(CallTimeout, ct);
        using var content = new StringContent(requestJson, Encoding.UTF8, "application/json");
        using var response = await http.PostAsync(Url(port, route), content, cts.Token);
        var body = await response.Content.ReadAsStringAsync(cts.Token);
        return new BrokerReply((int)response.StatusCode, body);
    }

    /// <summary>
    /// A config read: a bearer that is NOT a grant token.
    /// </summary>
    /// <remarks>
    /// <para>Separate from <see cref="PostAsync"/> because a grant token carries the port in its
    /// own text and this key does not — the caller has to have found the window some other way,
    /// which is why the port is a parameter here and a property of the token there.</para>
    /// <para>Empty body on purpose: the key identifies the entry, so there is nothing else to
    /// say, and a body would be one more thing for two implementations to agree about.</para>
    /// </remarks>
    public async Task<BrokerReply> PostBearerAsync(int port, string route, string bearer, CancellationToken ct = default)
    {
        using var cts = Bounded(CallTimeout, ct);
        using var request = new HttpRequestMessage(HttpMethod.Post, Url(port, route))
        {
            Content = new StringContent("{}", Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);

        using var response = await http.SendAsync(request, cts.Token);
        var body = await response.Content.ReadAsStringAsync(cts.Token);
        return new BrokerReply((int)response.StatusCode, body);
    }

    /// <summary>Read the names this window has enabled. No token, and none comes back.</summary>
    public async Task<BrokerReply> GetAsync(int port, string route, CancellationToken ct = default)
    {
        using var cts = Bounded(HealthTimeout, ct);
        using var response = await http.GetAsync(Url(port, route), cts.Token);
        var body = await response.Content.ReadAsStringAsync(cts.Token);
        return new BrokerReply((int)response.StatusCode, body);
    }

    /// <summary>
    /// The window's own refusal of a body over its limit, answered here and nothing sent; <c>null</c> for a body that fits.
    /// A window of 1.32.0 and older cuts the connection on such a body instead of answering, so it is never sent one (#486).
    /// </summary>
    private BrokerReply? TooLong(string requestJson) =>
        Encoding.UTF8.GetByteCount(requestJson) <= contract.MaxRequestBodyBytes()
            ? null
            : new BrokerReply(413, $$$"""{"error":{"code":"payload_too_large","message":"{{{BrokerContract.TooLong(contract.MaxRequestBodyBytes())}}}"}}""");

    /// <summary>
    /// The caller's token, bounded by this call's own ceiling — a LINKED source, so a session that ends cancels
    /// the call (and closes its connection, which is how the window learns the requester is gone) instead of the
    /// call holding on for its full ceiling (plan §5.3).
    /// </summary>
    private static CancellationTokenSource Bounded(TimeSpan ceiling, CancellationToken ct)
    {
        var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(ceiling);
        return cts;
    }

    private string Url(int port, string path) => $"http://127.0.0.1:{bridgePort ?? port}{path}";

    public void Dispose() => http.Dispose();
}
