using System.Net;
using System.Net.Sockets;
using System.Text;
using CredsBroker;

namespace CredsMcp.Tests.Support;

/// <summary>
/// A loopback "window" that passes the health probe and then never answers a POST — so a test can watch
/// whether the client hangs on, or lets go.
/// </summary>
/// <remarks>
/// <para>A raw <see cref="TcpListener"/> rather than a web host: what this observes is the CONNECTION — the
/// moment the client side closes it — and a framework would answer, buffer or time out on its own terms. The
/// health GET is answered with the contract's own service name; every POST is read whole and then held open
/// until the peer closes it, which is what a broker waiting on a consent modal looks like from outside.</para>
/// <para>It announces itself the way a window does: a <c>window-*.json</c> file in a directory the test points
/// <c>CREDS_ENDPOINT_DIR</c> at.</para>
/// </remarks>
internal sealed class StubBroker : IAsyncDisposable
{
    private static readonly TimeSpan StoppedWithin = TimeSpan.FromSeconds(30);

    private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
    private readonly CancellationTokenSource _stop = new();
    private readonly TaskCompletionSource _postArrived = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly TaskCompletionSource _postClosed = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly Task _accepting;
    private readonly Func<string, string, (int Status, string Body)?>? _script;

    /// <param name="script">How the window answers instead: by the request's method and path ("GET /v1/health") and its body.
    /// Null for a request cuts its connection without an answer.</param>
    internal StubBroker(Func<string, string, (int Status, string Body)?>? script = null)
    {
        _script = script;
        _listener.Start();
        _accepting = AcceptAsync();
    }

    internal int Port => ((IPEndPoint)_listener.LocalEndpoint).Port;

    /// <summary>Completes when a POST has been received in full and is being held.</summary>
    internal Task PostArrived => _postArrived.Task;

    /// <summary>Completes when the client closed the connection a held POST arrived on.</summary>
    internal Task PostClosed => _postClosed.Task;

    /// <summary>Write the announcement a window writes, into <paramref name="directory"/>.</summary>
    internal void Announce(string directory)
    {
        Directory.CreateDirectory(directory);
        File.WriteAllText(
            Path.Combine(directory, "window-stub.json"),
            $$"""{"pid":{{Environment.ProcessId}},"port":{{Port}},"socket":null,"startedAt":"2026-10-10T00:00:00.000Z"}""");
    }

    /// <summary>A pid that is live on every machine this runs on and is not the test process: init, or the Windows System process.</summary>
    internal static int AnotherLivePid => OperatingSystem.IsWindows() ? 4 : 1;

    /// <summary>The announcement of a second window: its own file, its own pid and its own start time, so a test can order several stubs.</summary>
    internal void Announce(string directory, string name, int pid, string startedAt)
    {
        Directory.CreateDirectory(directory);
        File.WriteAllText(
            Path.Combine(directory, $"window-{name}.json"),
            $$"""{"pid":{{pid}},"port":{{Port}},"socket":null,"startedAt":"{{startedAt}}"}""");
    }

    /// <summary>The endpoint the announcement names, for an in-process caller that skips the directory.</summary>
    internal Endpoint Endpoint => new(Environment.ProcessId, Port, null, "2026-10-10T00:00:00.000Z");

    private async Task AcceptAsync()
    {
        try
        {
            while (true)
            {
                var client = await _listener.AcceptTcpClientAsync(_stop.Token);
                _ = ServeAsync(client);
            }
        }
        catch (Exception e) when (e is OperationCanceledException or ObjectDisposedException or SocketException)
        {
            // Stopped.
        }
    }

    private async Task ServeAsync(TcpClient client)
    {
        using (client)
        {
            var stream = client.GetStream();
            var head = await ReadHeadAsync(stream);
            if (_script is not null)
            {
                await AnswerScriptAsync(stream, head, _script);
                return;
            }
            if (head.StartsWith("GET ", StringComparison.Ordinal))
            {
                await AnswerHealthAsync(stream);
                return;
            }
            await SkipBodyAsync(stream, ContentLength(head));
            _postArrived.TrySetResult();
            await HoldUntilClosedAsync(stream);
            _postClosed.TrySetResult();
        }
    }

    private static async Task AnswerScriptAsync(NetworkStream stream, string head, Func<string, string, (int Status, string Body)?> script)
    {
        var body = new byte[ContentLength(head)];
        await stream.ReadExactlyAsync(body);
        if (script(string.Join(' ', head.Split(' ').Take(2)), Encoding.UTF8.GetString(body)) is { } answer)
        {
            await AnswerAsync(stream, answer.Status, answer.Body);
        }
    }

    private static async Task<string> ReadHeadAsync(NetworkStream stream)
    {
        var head = new StringBuilder();
        var one = new byte[1];
        while (!head.ToString().EndsWith("\r\n\r\n", StringComparison.Ordinal) && await stream.ReadAsync(one) == 1)
        {
            head.Append((char)one[0]);
        }
        return head.ToString();
    }

    private static int ContentLength(string head) =>
        head.Split("\r\n")
            .Where(line => line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
            .Select(line => int.Parse(line["Content-Length:".Length..].Trim(), System.Globalization.CultureInfo.InvariantCulture))
            .FirstOrDefault();

    private static async Task SkipBodyAsync(NetworkStream stream, int length)
    {
        var buffer = new byte[Math.Max(length, 1)];
        var read = 0;
        while (read < length)
        {
            var n = await stream.ReadAsync(buffer.AsMemory(read, length - read));
            if (n == 0)
            {
                return;
            }
            read += n;
        }
    }

    internal static string HealthBody => $$"""{"ok":true,"service":"{{BrokerContract.Current.Service}}"}""";

    private static Task AnswerHealthAsync(NetworkStream stream) => AnswerAsync(stream, 200, HealthBody);

    private static async Task AnswerAsync(NetworkStream stream, int status, string body)
    {
        var reply = $"HTTP/1.1 {status} Stub\r\nContent-Type: application/json\r\nContent-Length: {Encoding.UTF8.GetByteCount(body)}\r\nConnection: close\r\n\r\n{body}";
        await stream.WriteAsync(Encoding.UTF8.GetBytes(reply));
    }

    /// <summary>Never answer; return when the peer closes (a read of 0 bytes) or the connection fails.</summary>
    private static async Task HoldUntilClosedAsync(NetworkStream stream)
    {
        var buffer = new byte[256];
        try
        {
            while (await stream.ReadAsync(buffer) > 0)
            {
                // Anything more the client sends is ignored; only its closing matters.
            }
        }
        catch (IOException)
        {
            // A reset is a close too.
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _stop.CancelAsync();
        try
        {
            // The loop ends first: a TcpListener stopped under a running loop answers "Not listening" (or, inside its
            // own accept, a NullReferenceException) when the loop starts its next accept after the stop (#234, #302,
            // PR #472). The bound turns an accept that cancelling did not end into a loud timeout, not a job dying
            // silently at its time limit.
            await _accepting.WaitAsync(StoppedWithin);
        }
        finally
        {
            _listener.Stop();
            _stop.Dispose();
        }
    }
}
