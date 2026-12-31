using System.Text.Json.Nodes;
using CredsBroker;
using CredsForDevs.ServiceDefaults;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;
using Serilog;
using Serilog.Core;

namespace CredsMcp;

/// <summary>
/// <c>creds-mcp</c> — the MCP half of CredsForDevs.
/// </summary>
/// <remarks>
/// <para>An MCP client (Claude Code, and others) starts this as its own child process and speaks
/// JSON-RPC to it over stdio. That process lifetime is why this is a separate binary rather than
/// a verb of the extension: the extension lives inside VS Code, and it has zero runtime
/// dependencies — a deliberate constraint that already cost this product the KDBX format, and
/// one an MCP SDK would have been the first exception to.</para>
/// <para><b>It holds no credential and can obtain none.</b> Everything it knows it asked a
/// running VS Code window for, over the loopback, through a route that answers only what a
/// person turned a switch on for. There is no response shape in this program with a field a
/// secret could travel in.</para>
/// <para><b>stdout carries the protocol.</b> One stray line on it corrupts the JSON-RPC stream,
/// and the failure looks like a protocol bug rather than a logging one — so every diagnostic
/// goes to stderr, and nothing here ever calls <c>Console.WriteLine</c>. This is not a
/// precaution taken on principle: the SDK's own hosted default logs to stdout, which was
/// measured on 2026-08-27, and is exactly why this program builds the server by hand instead of
/// taking the generic host.</para>
/// <para><b>A serving run logs to a file</b> (since 2026-10-09): its start, the client that shook hands,
/// and why it ended — <c>creds-mcp</c> natively, <c>creds-mcp-wsl</c> for the Linux half of the bridge,
/// through the repository's one logging configuration (<see cref="CredsLogging"/>), console on stderr.
/// <c>--help</c> and a usage error are one-shot answers and write no file.</para>
/// </remarks>
internal static class Program
{
    private const string ServerName = "creds-for-devs";

    /// <summary>The log file prefix of a run that serves the protocol here.</summary>
    internal const string AppName = "creds-mcp";

    /// <summary>The log file prefix of the Linux half of the WSL bridge — a pump, not a server.</summary>
    internal const string WslAppName = "creds-mcp-wsl";

    /// <summary>
    /// Set to <c>1</c> to serve without watching the parent — for a launcher that starts this binary as a child and exits,
    /// whose disappearance says nothing about the client (plan §5.9).
    /// </summary>
    internal const string NoParentWatchVariable = "CREDS_MCP_NO_PARENT_WATCH";

    /// <summary>The same source <c>ServerInfo.Version</c> answers the client from.</summary>
    /// <remarks>The assembly version, which <c>release.yml</c> stamps from the <c>mcp-v*</c> tag with
    /// <c>-p:Version</c>; <c>.github/scripts/version-smoke.sh</c> fails the release when <c>--version</c> does not
    /// print exactly that tag. A build without the stamp says the SDK default <c>1.0.0</c> — every release up to
    /// 0.10.0 did.</remarks>
    internal static string Version => typeof(Program).Assembly.GetName().Version?.ToString(3) ?? "0.0.0";

    private static void Note(string message) => Console.Error.WriteLine($"[creds-for-devs] {message}");

    /// <summary>What this process was started to do, before any of it happens.</summary>
    internal enum Startup
    {
        /// <summary>Print the help and leave.</summary>
        Help,

        /// <summary>An argument this binary does not take.</summary>
        Usage,

        /// <summary>Speak the protocol — here, or through the Windows half.</summary>
        Serve,

        /// <summary>Print this build's version (and, inside WSL, the Windows half's) and leave.</summary>
        Version,
    }

    /// <summary>
    /// Which of the four this invocation is.
    /// </summary>
    /// <remarks>
    /// <para>Pure, and separate from <see cref="Main"/>, because one of its consequences is not
    /// obvious: help and a usage error are answered on THIS side even inside WSL. Both are the same
    /// sentence from either half, and launching a Windows process to print a line a person asked
    /// for by hand — which is exactly what the release smoke check does — buys nothing.</para>
    /// <para><c>--caller &lt;record&gt;</c> is the one argument that IS a session: the Linux half of
    /// the WSL bridge forwards the caller record it computed, and this half serves with it rather
    /// than recomputing one from an environment that belongs to <c>wsl.exe</c>. Exactly one value,
    /// and everything else stays a usage error — an argument this build does not know must not
    /// become a relayed session that fails on the other side with a different message.</para>
    /// </remarks>
    internal static Startup Classify(string[] args) =>
        args switch
        {
            [] => Startup.Serve,
            ["--help" or "-h" or "help", ..] => Startup.Help,
            ["--version"] => Startup.Version,
            _ when IsForwarding(args) => Startup.Serve,
            _ => Startup.Usage,
        };

    /// <summary>
    /// Is this the arguments of a session the Linux half forwarded: <c>--caller &lt;record&gt;</c>, <c>--window &lt;pid&gt;</c>, or both in
    /// either order, each flag once with its one value. Nothing else — an argument this build does not know stays a usage error.
    /// </summary>
    private static bool IsForwarding(string[] args)
    {
        if (args.Length is not (2 or 4))
        {
            return false;
        }

        var seen = new HashSet<string>();
        for (var i = 0; i < args.Length; i += 2)
        {
            if (args[i] is not (CallerForwarding.Flag or WindowForwarding.Flag) || !seen.Add(args[i]))
            {
                return false;
            }
        }

        return true;
    }

    private static string? ValueOf(string[] args, string flag) =>
        IsForwarding(args) ? Enumerable.Range(0, args.Length / 2).Select(pair => pair * 2).Where(i => args[i] == flag).Select(i => args[i + 1]).FirstOrDefault() : null;

    /// <summary>The record the Linux half forwarded, still encoded — or <c>null</c> for a plain start.</summary>
    internal static string? ForwardedCaller(string[] args) => ValueOf(args, CallerForwarding.Flag);

    /// <summary>
    /// The window number the Linux half forwarded, or <c>null</c> when it sent none or sent something that is not a number —
    /// a wrong value changes nothing.
    /// </summary>
    internal static int? ForwardedWindow(string[] args) => Endpoints.WindowFrom(ValueOf(args, WindowForwarding.Flag));

    private static async Task<int> Main(string[] args)
    {
        var contract = BrokerContract.Current;

        // `--help` on stdout: a person running this by hand to see whether it works is not
        // speaking the protocol. Nothing after this line writes to stdout except the transport.
        switch (Classify(args))
        {
            case Startup.Help:
                Console.Out.WriteLine(HelpText);
                return 0;

            case Startup.Version:
                await WriteVersionAsync(Console.Out, WslInterop.ShouldRelayHere(), AskWindowsHalf(WslInterop.CredsMcp), WslInterop.CredsMcp.WindowsBinary());
                return 0;

            case Startup.Usage:
                Note($"unknown argument '{args[0]}' — by hand this binary takes only --help and --version; an MCP client speaks to it over stdin.");
                return contract.Exit("usage");

            default:
                return await ServeAsync(contract, ForwardedCaller(args), ForwardedWindow(args));
        }
    }

    /// <summary>
    /// Answer the protocol — from here, or from the Windows binary when we are inside WSL.
    /// </summary>
    /// <remarks>
    /// <para>The decision is the CLI's, unchanged and shared: two independent signals for "this is
    /// WSL", plus a guard against a Windows binary that is secretly a Linux one. What differs is
    /// what follows it — a session to carry rather than a call to relay.</para>
    /// <para><b>The caller record is computed BEFORE the branch</b>, so under the relay it is the
    /// LINUX half's environment that names the session — the half Claude Code actually spawned.
    /// A record forwarded to us is taken as it came and never recomputed: this half's environment
    /// belongs to <c>wsl.exe</c>, and a pid found in it would name somebody else's session. The
    /// one field this half does fill is the agent, from the client that shakes hands with it
    /// (<see cref="CallerSource"/>).</para>
    /// </remarks>
    private static async Task<int> ServeAsync(BrokerContract contract, string? forwarded, int? forwardedWindow)
    {
        var relayed = WslInterop.ShouldRelayHere();
        using var log = CredsLogging.Create(relayed ? WslAppName : AppName);
        var run = HostRun.Start(log, ModeOf(relayed, forwarded, forwardedWindow is not null), Version);
        try
        {
            var caller = forwarded is null ? CallerIdentity.Current(agent: string.Empty) : CallerIdentity.Decode(forwarded);
            // The window that asked (S6): forwarded, or this process's own variable — never this half's when the Linux half
            // spoke for the session, for the reason the caller record is never recomputed.
            var window = forwardedWindow ?? (forwarded is null ? WindowForwarding.FromEnvironment(Environment.GetEnvironmentVariable) : null);
            return run.End(relayed
                ? await RelayAsync(contract, caller, window, log, run)
                : await ServeHereAsync(contract, caller, forwarded is null, window, log, run));
        }
        catch (Exception e)
        {
            run.Crash(e);
            throw;
        }
    }

    /// <summary>
    /// The start line's mode. A forwarded caller record is named only as PRESENT — its content is a
    /// session id and a folder name, and nothing from argv is ever logged (plan §5.1).
    /// </summary>
    internal static string ModeOf(bool relayed, string? forwarded, bool windowForwarded = false) =>
        (relayed, forwarded) switch
        {
            (true, _) => "wsl-pump",
            (false, null) => "serve" + (windowForwarded ? ", window forwarded by the Linux half" : string.Empty),
            _ => "serve, caller forwarded by the Linux half" + (windowForwarded ? ", window forwarded by the Linux half" : string.Empty),
        };

    private static async Task<HostEnding> ServeHereAsync(BrokerContract contract, CallerRecord caller, bool ownSession, int? window, Logger log, HostRun run)
    {
        try
        {
            // The tab title is read per call, and only from THIS process's own environment: a
            // record forwarded from the Linux half gets no provider, because here the environment
            // belongs to wsl.exe and would name somebody else's session (issue #136, D6).
            var source = new CallerSource(caller, ownSession ? CallerIdentity.TabTitleSource() : null);
            // Not `await using`: ServeOnAsync owns it and closes it inside the shutdown deadline.
            var transport = new StdioServerTransport(ServerName);
            using var signals = ShutdownSignals.Register();
            using var parent = WatchParent(log);
            var lifetime = new LifetimeSignals(transport.MessageReader.Completion, parent.Gone, signals.Received);
            return await ServeOnAsync(transport, contract, source, log, lifetime, LifetimeTimings.Default, run.ForcedExit(log), window);
        }
        catch (Exception e) when (e is IOException or ObjectDisposedException)
        {
            // The client went away mid-stream. Not a failure of ours — Information, not an error — but
            // the exception goes to the file with it, so a disconnect that was not one can be read.
            log.Information(e, "the MCP client closed the connection");
            return new HostEnding(0, ExitReason.ClientDisconnected);
        }
    }

    /// <summary>
    /// Inside WSL: become the stdio of the Windows binary, which can reach the window.
    /// </summary>
    /// <remarks>
    /// <para>The one failure worth a sentence is a missing Windows binary, because it is the one a
    /// person can fix — and the message has to name the variable, since <c>creds-mcp.exe</c> is
    /// installed into the extension's own storage and deliberately not put on the PATH.</para>
    /// <para>The pump holds its Windows child in a <see cref="ChildLifetime"/> (E3): the four termination signals
    /// — Claude Code ends a server with SIGINT — and this process's parent, watched by the same rule as a server
    /// answering here (<see cref="WatchParent(ILogger)"/>: off under the kill switch), end the session and stop
    /// the child; past the backstop the process is exited through the same forced exit the server uses.</para>
    /// </remarks>
    private static async Task<HostEnding> RelayAsync(BrokerContract contract, CallerRecord caller, int? window, Logger log, HostRun run)
    {
        try
        {
            using var lifetime = ChildLifetime.Start(log, WatchParent(log), ChildLifetime.DefaultGrace, run.ForcedExit(log));
            LogParentDeathGuard(log);
            // Once per session, never per call: ask the Windows half whether it knows `--caller`,
            // and hand it the record only if it does. An old half handed the flag would die with a
            // usage error before the handshake — a dead server, not a degraded one.
            // One launch of the probe serves both flags: `--window` has its own check of the help text, not its own process.
            var help = new Lazy<Task<string?>>(() => WslInterop.CredsMcp.CaptureAsync(["--help"], CallerForwarding.ProbeTimeout));
            var callerArgs = await CallerForwarding.ArgumentsForAsync(
                caller,
                () => help.Value,
                CallerForwarding.ProbeTimeout,
                sentence => log.Warning("{Sentence}", sentence));
            var windowArgs = await WindowForwarding.ArgumentsForAsync(
                window,
                () => help.Value,
                CallerForwarding.ProbeTimeout,
                sentence => log.Warning("{Sentence}", sentence));
            return await WslPump.RunAsync([.. callerArgs, .. windowArgs], lifetime, log);
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            return WindowsHalfMissing(contract, log, e.GetType().Name);
        }
        catch (Exception e) when (e is IOException or ObjectDisposedException)
        {
            log.Information(e, "the MCP client closed the connection");
            return new HostEnding(0, ExitReason.ClientDisconnected);
        }
    }

    /// <summary>
    /// Say, once per session, whether the parent-death guard is armed (defect D of
    /// PLAN_wsl_bridge_outlives_its_client.md, §5.11). When it is not — <c>setpriv</c> missing from the trusted
    /// system directories, present but lacking <c>--pdeathsig</c>, switched off, or the binary unresolved — a Windows
    /// half a process-tree terminator leaves SIGSTOPped and orphaned could outlive this session, exactly as it did
    /// before the fix; the WARNING makes that stale state observable in the log instead of silent.
    /// </summary>
    private static void LogParentDeathGuard(ILogger log)
    {
        // The ACTUAL arming decision for this binary (setpriv present AND the binary resolves), with the real reason
        // it is off named as a fact — a configured switch is not a missing tool (code round, findings 1/5/10/13).
        var (warn, message) = GuardLogLine(WslInterop.CredsMcp.WillArmParentDeath(), WslInterop.GuardStatus());
        if (warn)
        {
            log.Warning("{Guard:l}", message);
        }
        else
        {
            log.Debug("{Guard:l}", message);
        }
    }

    /// <summary>Pure: whether the guard line is a WARNING, and its text — so the real off-reason is a unit decision, and the complexity stays ≤ 4.</summary>
    internal static (bool Warn, string Message) GuardLogLine(bool willArm, WslInterop.ParentDeathGuard status) =>
        willArm
            ? (false, "the Windows half is launched through setpriv --pdeathsig KILL: it dies with this wrapper")
            : status switch
            {
                WslInterop.ParentDeathGuard.SwitchedOff =>
                    (false, $"parent-death guard off by {WslInterop.NoParentDeathGuardVariable}=1: the Windows half is launched directly"),
                WslInterop.ParentDeathGuard.NoSetpriv =>
                    (true, "parent-death guard off: setpriv (util-linux) was not found in the trusted system directories, so a Windows half "
                        + "left stopped and orphaned could outlive this session (defect D). Install setpriv to arm it."),
                WslInterop.ParentDeathGuard.SetprivLacksPdeathsig =>
                    (true, "parent-death guard off: setpriv is present but does not support --pdeathsig (util-linux < 2.33, or busybox), so a "
                        + "Windows half left stopped and orphaned could outlive this session (defect D). Upgrade util-linux to arm it."),
                _ =>
                    (false, "parent-death guard not armed: the Windows binary did not resolve, so it is launched directly "
                        + "(a genuinely missing one is reported with the exit-99 diagnosis as it starts)"),
            };

    /// <summary>
    /// The one start failure a person can fix, said in words — naming the exception's TYPE and never the
    /// exception: its message can carry the path the override variable named, and an environment value is
    /// never logged (plan §5.1; E1 code round 2, finding 2). Its own method for that reason, so the rule
    /// "a log in a catch carries the exception" (Sonar S6667) is kept everywhere it can be.
    /// </summary>
    private static HostEnding WindowsHalfMissing(BrokerContract contract, ILogger log, string failure)
    {
        log.Error(
            "this looks like WSL, but creds-mcp.exe could not be started ({Failure}). Set {Variable} to its "
                + "full path — \"Install the MCP Server…\" puts it in the extension's storage rather than on the PATH.",
            failure,
            WslInterop.McpBinaryOverrideVariable);
        return new HostEnding(contract.Exit("toolMissing"), ExitReason.WindowsHalfMissing);
    }

    /// <summary>
    /// The parent watch for a server answering here (plan §5.9) — or, with the reason in the log, none.
    /// </summary>
    private static ParentWatch WatchParent(ILogger log) => WatchParent(log, Environment.GetEnvironmentVariable);

    /// <summary><see cref="WatchParent(ILogger)"/> over an injectable environment, so both branches run in a test.</summary>
    internal static ParentWatch WatchParent(ILogger log, Func<string, string?> env)
    {
        var off = ParentWatchOff(env(WslInterop.RelayedVariable), env(NoParentWatchVariable));
        return off.Length > 0 ? ParentWatch.Off(off, log) : ParentWatch.Start(log);
    }

    /// <summary>
    /// Why the parent is NOT watched, or empty when it is.
    /// </summary>
    /// <remarks>
    /// <para>Started by the Linux half of the WSL bridge (<see cref="WslInterop.RelayedVariable"/> present, the same
    /// test <see cref="WslInterop.ShouldRelayHere"/> makes): the Windows parent of an interop child is the
    /// distribution's session-long <c>wsl.exe</c>, whose life says nothing about the client — end-of-stream, which
    /// the bridge delivers (measured), is the signal there.</para>
    /// <para>The kill switch is for a launcher that starts this binary as a child and then exits (one that execs it is
    /// replaced by it, and there is nothing to lose): its disappearance is
    /// normal, and watching it would end every session it starts.</para>
    /// </remarks>
    internal static string ParentWatchOff(string? relayedFromWsl, string? killSwitch) =>
        (relayedFromWsl, killSwitch) switch
        {
            (_, "1") => $"{NoParentWatchVariable}=1",
            (not null, _) => "started by the Linux half of the WSL bridge, whose parent says nothing about the client",
            _ => string.Empty,
        };

    /// <summary>
    /// What <c>--version</c> prints: this build, and inside WSL the Windows half the bridge would start.
    /// </summary>
    /// <remarks>
    /// <para>The first line is <c>creds-mcp &lt;version&gt;</c> from <see cref="Version"/> — the same source the
    /// protocol's <c>ServerInfo.Version</c> answers from. It exists because nothing could tell which build a
    /// client's config points at (plan §4): the extension's stale-install check (§5.8) reads it.</para>
    /// <para>Inside WSL a second line asks the Windows half with the same bounded, hermetic probe the
    /// <c>--caller</c> check uses, and names the executable it asked. A half older than this flag answers with a
    /// usage error — a non-zero exit, read as <c>older than --version</c>; one that cannot be started is said so.</para>
    /// <para>This build's line is written FIRST and flushed before the probe starts (final code round, finding 2):
    /// a Windows half that is slow to start must not hide the answer this binary already has.</para>
    /// </remarks>
    internal static async Task WriteVersionAsync(TextWriter output, bool insideWsl, Func<Task<string?>> askWindowsHalf, string windowsPath)
    {
        await output.WriteLineAsync($"creds-mcp {Version}");
        await output.FlushAsync();
        if (insideWsl)
        {
            await output.WriteLineAsync($"windows half: {await WindowsHalfAsync(askWindowsHalf)} ({windowsPath})");
        }
    }

    /// <summary>The hermetic, bounded <c>--version</c> probe of one Windows half.</summary>
    internal static Func<Task<string?>> AskWindowsHalf(WindowsBridge windowsHalf) =>
        () => windowsHalf.CaptureAsync(["--version"], CallerForwarding.ProbeTimeout);

    /// <summary>The Windows half's own first line, or why there is none.</summary>
    private static async Task<string> WindowsHalfAsync(Func<Task<string?>> askWindowsHalf)
    {
        try
        {
            return WindowsHalfAnswer(await askWindowsHalf());
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            return "not started";
        }
    }

    /// <summary>
    /// The probe's stdout as one line. Three different facts, three different words (final code round, finding 1):
    /// no answer at all — a usage error or a timeout, which is what a half older than this flag gives — is not the
    /// same as an answer that holds no version.
    /// </summary>
    internal static string WindowsHalfAnswer(string? stdout) =>
        stdout switch
        {
            null => "older than --version, or no answer",
            _ when FirstLine(stdout) is { Length: > 0 } first => first,
            _ => "answered without a version",
        };

    private static string FirstLine(string text) =>
        text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries) is [var first, ..] ? first : string.Empty;

    /// <summary>
    /// Serve one session over <paramref name="transport"/> until the client, a signal or the parent ends it.
    /// </summary>
    /// <remarks>
    /// <para>The transport is a parameter so the whole server — tools, filter, lifetime — runs in-process over
    /// a pair of pipes in a test, not only as the built binary over the console (<c>ServeOnAsync</c> tests).</para>
    /// <para><b>Never <c>server.RunAsync()</c> without a token</b> (defect A): <see cref="ServerLifetime"/> holds
    /// it, and cancelling it is the only thing that ends an open <c>subscriptions/listen</c>.</para>
    /// <para><b>The transport is OWNED from here on</b>: it is disposed inside the run, after the server, so the
    /// shutdown deadline covers closing it as well (own review, finding 2). After a signal or a lost parent stdin
    /// is still open, and closing it is the step most likely to hang.</para>
    /// </remarks>
    internal static Task<HostEnding> ServeOnAsync(
        TransportBase transport,
        BrokerContract contract,
        CallerSource source,
        ILogger log,
        LifetimeSignals signals,
        LifetimeTimings timings,
        Action<HostEnding> forceExit,
        int? window = null) =>
        ServerLifetime.RunAsync(
            ct => ServeUntilAsync(transport, Options(contract, source, log, window), source, ct), signals, timings, log, forceExit, TimeProvider.System);

    /// <summary>The run itself: the server over the transport until <paramref name="ct"/>, then both closed.</summary>
    private static async Task ServeUntilAsync(TransportBase transport, McpServerOptions options, CallerSource source, CancellationToken ct)
    {
        await using (transport)
        {
            await using var server = McpServer.Create(transport, options);
            // The side that spoke to the client names the client.
            source.Bind(server);
            await server.RunAsync(ct);
        }
    }

    private static McpServerOptions Options(BrokerContract contract, CallerSource source, ILogger log, int? window) =>
        new()
        {
            ServerInfo = new ModelContextProtocol.Protocol.Implementation { Name = ServerName, Version = Version },
            ServerInstructions = Instructions,
            // Method names and the client's name only — never a body (plan §5.1). Part of the options as
            // constructed rather than added to them afterwards.
            Filters = new McpServerFilters
            {
                Message = new McpMessageFilters { IncomingFilters = [new ClientNaming(log).Filter] },
            },
            ToolCollection = [.. ToolsFor(contract, source, window)],
        };

    /// <summary>
    /// Every tool this server offers. The tools capture the holder, not a value: ClientInfo is null until the
    /// handshake this process is about to answer, so the client's name and the tab title are read per call
    /// (<see cref="CallerSource"/> explains why).
    /// </summary>
    /// <remarks>
    /// Every delegate takes a <see cref="CancellationToken"/> as its LAST parameter: the SDK binds it to the
    /// request — cancelled by the client's <c>notifications/cancelled</c> and by the run token
    /// <see cref="ServerLifetime"/> cancels — and leaves it out of the schema a model sees (asserted by
    /// <c>ToolCancellationTests</c>). It flows to the broker call, so a session that ends closes its connection
    /// instead of holding it for the broker's ten-minute ceiling (plan §5.3).
    /// </remarks>
    internal static IEnumerable<McpServerTool> ToolsFor(BrokerContract contract, CallerSource source, int? window = null) =>
    [
        ListTool(contract),
        ConfigSnippetTool(contract),
        FolderListTool(contract),
        .. KindTools(contract),
        .. FolderTool(contract, source),
        .. UseTools.All.Select(tool => UseTool(contract, tool, source, window)),
    ];

    /// <summary>
    /// The one tool, with the hints an MCP client uses to decide how carefully to treat it.
    /// </summary>
    /// <remarks>
    /// <c>ReadOnly</c> and <c>Idempotent</c> are true and <c>Destructive</c> is false, all three
    /// honestly: this reads a list and changes nothing. They are the hints a client may use to
    /// skip a confirmation, which is exactly why they must never be optimistic — the verbs that
    /// DO change something will declare the opposite.
    /// </remarks>
    private static McpServerTool ListTool(BrokerContract contract) =>
        McpServerTool.Create(
            async (CancellationToken cancellationToken = default) => Answer.From(await Tools.ListAsync(contract, cancellationToken)),
            new McpServerToolCreateOptions
            {
                Name = Tools.ListName,
                Title = "List credentials opened to agents",
                Description = Tools.ListDescription,
                ReadOnly = true,
                Idempotent = true,
                Destructive = false,
                OpenWorld = false,
            });

    /// <summary>
    /// One action tool, with the hints that decide how carefully a client treats it.
    /// </summary>
    /// <remarks>
    /// <para><b>None of these is read-only and none is idempotent</b>, and saying so is the
    /// point: every one of them runs something on a real machine with a real credential.
    /// `Destructive` is true for the same reason — a client may use these hints to skip a
    /// confirmation of its own, and this is not the place to be optimistic. The window's consent
    /// modal is unaffected either way; it asks regardless.</para>
    /// <para>Two parameters at most, and each named for what the broker calls it. A tool taking
    /// a whole JSON body would be a tool letting a model choose which fields this program
    /// sends.</para>
    /// </remarks>
    /// <summary>
    /// The config-snippet tool (tails T10). Read-only and idempotent honestly: it returns
    /// public text assembled from an entry's file name and format, raises no modal, and cannot
    /// reach a secret — the response has no field one could travel in.
    /// </summary>
    private static McpServerTool ConfigSnippetTool(BrokerContract contract) =>
        McpServerTool.Create(
            async (string entry, string? language, string? variant, CancellationToken cancellationToken = default) =>
                Answer.From(await Tools.ConfigSnippetAsync(contract, entry, language, variant, cancellationToken)),
            new McpServerToolCreateOptions
            {
                Name = Tools.ConfigSnippetName,
                Title = "How code reads one config entry",
                Description = Tools.ConfigSnippetDescription,
                ReadOnly = true,
                Idempotent = true,
                Destructive = false,
                OpenWorld = false,
            });

    /// <summary>
    /// The folder listing: read-only and idempotent, honestly.
    /// </summary>
    /// <remarks>
    /// It reads a list, raises no modal and changes nothing. Folders hold no secret, so unlike
    /// every other read here there is no half to leave out — what limits the answer is only what
    /// somebody opened.
    /// </remarks>
    private static McpServerTool FolderListTool(BrokerContract contract) =>
        McpServerTool.Create(
            async (CancellationToken cancellationToken = default) => Answer.From(await FolderTools.ListAsync(contract, cancellationToken)),
            new McpServerToolCreateOptions
            {
                Name = FolderTools.ListName,
                Title = "List folders opened to agents",
                Description = FolderTools.ListDescription,
                ReadOnly = true,
                Idempotent = true,
                Destructive = false,
                OpenWorld = false,
            });

    /// <summary>
    /// The catalogue: what a kind is, and what one kind takes.
    /// </summary>
    /// <remarks>
    /// Read-only and idempotent, honestly — more so than any other read here: the answer is a table
    /// the window carries, the same in every vault, gated by no switch because it discloses nothing a
    /// person has. Both exist because an agent asked to "store a PowerShell command" had no way to
    /// learn what a terminal entry is, and stored a host on it.
    /// </remarks>
    private static IEnumerable<McpServerTool> KindTools(BrokerContract contract) =>
    [
        McpServerTool.Create(
            async (CancellationToken cancellationToken = default) => Answer.From(await Tools.KindsAsync(contract, cancellationToken)),
            ReadOptions(Tools.KindsName, "List the kinds of entry", Tools.KindsDescription)),
        McpServerTool.Create(
            async (string kind, CancellationToken cancellationToken = default) => Answer.From(await Tools.KindHelpAsync(contract, kind, cancellationToken)),
            ReadOptions(Tools.KindHelpName, "What one kind of entry takes", Tools.KindHelpDescription)),
    ];

    private static McpServerToolCreateOptions ReadOptions(string name, string title, string description) =>
        new()
        {
            Name = name,
            Title = title,
            Description = description,
            ReadOnly = true,
            Idempotent = true,
            Destructive = false,
            OpenWorld = false,
        };

    /// <summary>
    /// The three folder verbs.
    /// </summary>
    /// <remarks>
    /// <para>None is read-only and none is idempotent, and the hints say so: each changes the
    /// person's tree. `Destructive` is true for all three because a client may use these to skip
    /// a confirmation of its own, and a rename that reappears somewhere unexpected is not a thing
    /// to be optimistic about — a move carries a folder's agent-access answers to its whole
    /// contents.</para>
    /// <para>The parameter names are the broker's own, and the SET of them is the whole
    /// no-escalation rule on this side: there is no parameter a model could put the switches in,
    /// because the delegates below declare every field that travels.</para>
    /// </remarks>
    private static IEnumerable<McpServerTool> FolderTool(BrokerContract contract, CallerSource caller) =>
    [
        McpServerTool.Create(
            async (string name, string parent, string? folderType = null, CancellationToken cancellationToken = default) =>
                Answer.From(await FolderTools.InvokeAsync(contract, "create", caller.Current, [("name", name), ("parent", parent), ("folderType", folderType)], cancellationToken)),
            FolderOptions(FolderTools.CreateName, "Create a folder", FolderTools.CreateDescription)),
        McpServerTool.Create(
            async (string folder, string? name = null, string? parent = null, string? folderType = null, CancellationToken cancellationToken = default) =>
                Answer.From(await FolderTools.InvokeAsync(contract, "edit", caller.Current, [("folder", folder), ("name", name), ("parent", parent), ("folderType", folderType)], cancellationToken)),
            FolderOptions(FolderTools.EditName, "Rename, move or retype a folder", FolderTools.EditDescription)),
        McpServerTool.Create(
            async (string folder, CancellationToken cancellationToken = default) =>
                Answer.From(await FolderTools.InvokeAsync(contract, "delete", caller.Current, [("folder", folder)], cancellationToken)),
            FolderOptions(FolderTools.DeleteName, "Move a folder to the Trash", FolderTools.DeleteDescription)),
    ];

    private static McpServerToolCreateOptions FolderOptions(string name, string title, string description) =>
        new()
        {
            Name = name,
            Title = title,
            Description = description,
            ReadOnly = false,
            Idempotent = false,
            Destructive = true,
            OpenWorld = true,
        };

    /// <summary>
    /// The generation options, as the fields the broker reads.
    /// </summary>
    /// <remarks>
    /// <para>Built here, one named parameter at a time, rather than taken as an object: a tool
    /// that accepted a settings blob would be a tool letting a model decide which fields this
    /// program sends, which is the thing every body on this surface is built to avoid.</para>
    /// <para>An option left null is left OUT, never sent as a default. Absent means "as you
    /// normally would" on the far side, and sending a default would turn every call into an
    /// explicit instruction — including the one that asked for nothing.</para>
    /// </remarks>
    private static IReadOnlyList<(string, string?)> Draw(
        int? length,
        bool? lower,
        bool? upper,
        bool? digits,
        bool? symbols,
        bool? avoidAmbiguous,
        int? words,
        string? separator) =>
    [
        ("length", length?.ToString()),
        ("lower", Word(lower)),
        ("upper", Word(upper)),
        ("digits", Word(digits)),
        ("symbols", Word(symbols)),
        ("avoidAmbiguous", Word(avoidAmbiguous)),
        ("words", words?.ToString()),
        // A separator may legitimately be the EMPTY string ("join the words"), which every other
        // field here treats as absent — so it is passed through as it came and the far side
        // decides, rather than being silently turned into a dash.
        ("separator", separator),
    ];

    /// <summary>`true`/`false` as the words the broker's reader accepts, or nothing.</summary>
    private static string? Word(bool? flag) => flag is null ? null : (flag.Value ? "true" : "false");

    private static McpServerTool UseTool(BrokerContract contract, UseTools.UseTool tool, CallerSource caller, int? window) =>
        StartSchema.Declare(tool.Action, McpServerTool.Create(
            ArgumentsFor(contract, tool, caller, window),
            new McpServerToolCreateOptions
            {
                Name = tool.Name,
                Title = tool.Title,
                Description = tool.Description,
                ReadOnly = false,
                Idempotent = false,
                Destructive = true,
                OpenWorld = true,
            }));

    /// <summary>
    /// The delegate whose parameters become the tool's schema.
    /// </summary>
    /// <remarks>
    /// Three shapes, because three is how many the seven actions need: an entry alone, an entry
    /// and a command, an entry and a query. The parameter NAMES are what a model sees and fills
    /// in, so they are the broker's own words rather than anything invented here. The caller is
    /// NOT a parameter — it is read from the holder on each call — so no schema here moved when
    /// the label arrived.
    /// </remarks>
    private static Delegate ArgumentsFor(BrokerContract contract, UseTools.UseTool tool, CallerSource caller, int? window) =>
        tool.Action switch
        {
            "exec" => async (string entry, string command, CancellationToken cancellationToken = default) =>
                Answer.From(await UseTools.InvokeAsync(contract, tool, caller.Current, entry, "command", command, cancellationToken)),
            "query" => async (string entry, string query, CancellationToken cancellationToken = default) =>
                Answer.From(await UseTools.InvokeAsync(contract, tool, caller.Current, entry, "query", query, cancellationToken)),
            // `delete` takes only the entry: there is no second argument, because there is no
            // second destination. That is the permission, not a default.
            // The generation options ride along, named one by one. A model cannot add a field to
            // a body it does not compose, which is the same rule the window keeps on its side.
            // `terminal` takes the entry and, optionally, the name of a tmux session and how to attach it. Defaults, not just
            // nullable types: a parameter with no default is REQUIRED in the schema, and a plain call would fail to bind.
            "terminal" => async (string entry, string? session = null, string? sessionMode = null, JsonNode? start = null, bool keepFocus = false, CancellationToken cancellationToken = default) =>
                Answer.From(await UseTools.TerminalAsync(contract, tool, caller.Current, entry, session, sessionMode, cancellationToken, window, start, keepFocus)),
            "endSession" => async (string entry, string session, RequestContext<CallToolRequestParams> request, CancellationToken cancellationToken = default) =>
                Answer.From(UseTools.EndSessionExtraRefusal(request.Params?.Arguments?.Keys) is { } refusal
                    ? UseTools.Failure(refusal, "Call again with entry and session only.")
                    : await UseTools.EndSessionAsync(contract, tool, caller.Current, entry, session, window, cancellationToken)),
            "putImage" => async (string entry, string session, string destination, int port, string format, string data, CancellationToken cancellationToken = default) =>
                Answer.From(await PutImage.InvokeAsync(contract, tool, caller.Current, new PutImage.Call(entry, session, destination, port, format, data), window, cancellationToken)),
            "rotate" => async (
                    string entry,
                    string statement,
                    string? secretKind = null,
                    int? length = null,
                    bool? lower = null,
                    bool? upper = null,
                    bool? digits = null,
                    bool? symbols = null,
                    bool? avoidAmbiguous = null,
                    int? words = null,
                    string? separator = null,
                    CancellationToken cancellationToken = default) =>
                Answer.From(await UseTools.RotateAsync(
                    contract,
                    tool,
                    caller.Current,
                    new UseTools.Rotation(entry, statement, secretKind, Draw(length, lower, upper, digits, symbols, avoidAmbiguous, words, separator)),
                    cancellationToken)),
            // The one shape with no entry id: there is no entry yet. The parameter names are
            // what a model fills in, so they are the words the broker's body uses.
            // Defaults, not just nullable types: a parameter with no default is REQUIRED in the
            // generated schema, so a call that left `folder` out — the ordinary case, when only
            // one folder is open — failed to bind and reached the model as "an error occurred".
            // `fields` is the one OBJECT parameter on this surface, and the exception is deliberate:
            // it is the kind's own shape, judged by the window against its table, and the window is
            // the only side that knows what each kind takes. Declaring the shapes here would be the
            // second table this plan exists to avoid.
            "create" => async (
                    string name,
                    string kind,
                    string? secretKind = null,
                    string? secret = null,
                    string? folder = null,
                    JsonObject? fields = null,
                    string? host = null,
                    string? user = null,
                    int? port = null,
                    int? length = null,
                    bool? lower = null,
                    bool? upper = null,
                    bool? digits = null,
                    bool? symbols = null,
                    bool? avoidAmbiguous = null,
                    int? words = null,
                    string? separator = null,
                    CancellationToken cancellationToken = default) =>
                Answer.From(await UseTools.CreateAsync(
                    contract,
                    tool,
                    caller.Current,
                    name,
                    kind,
                    secretKind,
                    secret,
                    folder,
                    host,
                    user,
                    port,
                    Draw(length, lower, upper, digits, symbols, avoidAmbiguous, words, separator),
                    fields,
                    cancellationToken)),
            _ => async (string entry, CancellationToken cancellationToken = default) =>
                Answer.From(await UseTools.InvokeAsync(contract, tool, caller.Current, entry, null, null, cancellationToken)),
        };

    /// <summary>
    /// What the client is told about this server before any tool is called.
    /// </summary>
    /// <remarks>
    /// Short on purpose. Two facts change how a model behaves — that an empty list is a
    /// permission state rather than an empty vault, and that secrets are not obtainable here at
    /// all — and everything else it can learn by calling the tool.
    /// </remarks>
    internal const string Instructions =
        """
        CredsForDevs holds this person's credentials. Start with creds_list: it shows the entries
        they explicitly opened to you, and each one's `can` says what you may do with it.

        You can never read a secret. Passwords, private keys, VPN configs and one-time-code seeds
        are not obtainable through this server by any request — the window holds them, uses them
        on your behalf, and answers with the result.

        An action may ask the person first, in their editor, showing them the real entry and the
        real command. How often is the entry you are USING — every time (the default), once every
        12 hours, or never, as that entry says. Creating, deleting and every folder verb always
        ask. Plan for the dialog: make one call, not twenty, and expect a few seconds when it comes.

        An empty list means nothing has been opened to you yet — not that they have no
        credentials. Tell them they can open one in VS Code: right-click the entry, Edit, and the
        Agent access section.

        Folders are the second thing you may be given, and they have their own switches: creds_folders
        lists the ones opened to you, and creds_create_folder / creds_edit_folder / creds_delete_folder
        act on them. Use them when you are provisioning and want what you store to land somewhere
        sensible. You can never change a switch — no request here has a field for one — and a folder
        can only be moved somewhere the same grant already reaches, because a folder passes its answers
        down to everything inside it. Before creating, look at the folder's `holds` and `fields`; if
        you are not told exactly what to create, call creds_kinds and creds_kind_help.

        Every answer here is JSON, as text. **Read it before believing a call worked**: a refusal
        arrives as an ordinary successful result whose body is {"error": "...", "hint": "..."} —
        the person declining, a switch being off, a stale id and a prompt nobody answered all look
        like that, and none of them raises a protocol error. `error` says what happened, `hint`
        says what to do about it, and both are meant to be passed on to the person rather than
        summarised away.

        A `config` entry is a whole config file the vault keeps out of git — the app reads it at
        startup through a key only the person can mint. creds_config_snippet gives you the exact
        code to paste, per language, and the file it goes into; `codeAccessEnabled` on the list
        says whether the key exists yet. You wire the code; the person mints the key.
        """;

    /// <summary>
    /// What <c>--help</c> prints. Internal because the Linux half of the WSL bridge probes the
    /// Windows half's help for the word <c>--caller</c> before passing it — the text is both the
    /// documentation and that probe's signal, and a test pins the two together.
    /// </summary>
    internal const string HelpText =
        """
        creds-mcp — the MCP server for CredsForDevs.

        It is not run by hand: an MCP client starts it and speaks JSON-RPC to it over stdin and
        stdout. By hand it answers only --help and --version (which, inside WSL, also asks the
        Windows half for its version and names the executable it asked). Everything it answers comes from a running VS Code
        window with the CredsForDevs extension, over the loopback, and only for entries whose
        Agent access switches are on.

        Configure it in your MCP client:

          { "mcpServers": { "creds": { "command": "creds-mcp" } } }

        Or use "CredsForDevs: Install the MCP Server" from the extension's menu, which puts the
        binary somewhere on PATH and writes that block for you.

        Inside WSL it needs no configuration either: the window is on Windows, so this binary
        hands the whole session to creds-mcp.exe through WSL interop and carries its stdio. Set
        CREDS_MCP_WINDOWS_BINARY to the full path when that executable is not on the interop PATH
        — which is the ordinary case, since the extension installs it into its own storage.

        The consent modal in the window names who is asking — the agent (from the MCP client's
        own name and version), its session id and name, and the folder it works in, as reported by
        this process's environment. Under WSL the Linux half computes that record and passes it to
        creds-mcp.exe as `--caller <base64url json>`; the Windows half never recomputes it. It is a
        label the person sees, never a permission — the modal says so.

        A call that opens a tmux session in a terminal (creds_open_terminal with `session`), ends
        one (creds_end_session), or stores an image for one (creds_put_image), asks the window that asked first, when this process was started in one of its terminals: the extension
        sets CREDS_WINDOW there to the number of its announcement. Under WSL the Linux half passes it
        to creds-mcp.exe as `--window <pid>`. A missing, dead or wrong value changes nothing, and every
        other call keeps its order. It chooses which window is asked first and never what is allowed.

        It ends when its client is gone: stdin closing (in-flight work gets a second to finish),
        SIGINT/SIGTERM/SIGHUP/SIGQUIT, or the process that started it exiting. Set
        CREDS_MCP_NO_PARENT_WATCH=1 when a launcher starts it as a child and then exits.

        Tools: creds_list, creds_folders, creds_kinds and creds_kind_help, then creds_exec /
        creds_query / creds_run / creds_open_terminal / creds_end_session / creds_put_image / creds_vpn_up /
        creds_vpn_down / creds_export_env / creds_create, and the folder verbs creds_create_folder /
        creds_edit_folder / creds_delete_folder — each gated by that
        entry or folder's own switch, and by the person's approval. How often they are asked is the
        consent setting of the ENTRY you are using: every time, once every 12 hours, or never.
        Creating and deleting an entry always ask, and so does every folder verb — a folder can
        carry that setting for the entries inside it, but acting on the folder itself always asks.
        """;
}
