using System.Text.Json;

using CredsBroker;

namespace CredsCli;

/// <summary>
/// <c>creds</c> — the terminal half of CredsForDevs.
/// </summary>
/// <remarks>
/// <para>It holds no credential and can obtain none. All it has is a grant token naming a
/// loopback port in the VS Code window that minted it and authorizing exactly one entity there.
/// The window performs the action; this process relays the request and prints what comes back.
/// There is no response shape in the protocol with a field a secret could travel in.</para>
/// <para>A remote command's own exit code passes through untouched, so <c>&amp;&amp;</c>,
/// <c>||</c> and <c>$?</c> behave around <c>creds</c> exactly as they would around a real
/// <c>ssh</c>. Failures of the mechanism itself use a reserved high band and always print a
/// <c>[creds-for-devs]</c> line to stderr, so a collision with a remote code stays legible.</para>
/// </remarks>
internal static class Program
{
    /// <summary>
    /// What the consent modal calls this binary.
    /// </summary>
    /// <remarks>
    /// No version in the label: <c>creds --version</c> answers that, from the number <c>release.yml</c>
    /// stamps at publish (<see cref="VersionLine"/>). A shell Claude Code spawned inherits its session id, so a call from an
    /// agent's terminal reads <c>creds CLI · session … · in …</c> and one from a person's own
    /// terminal reads <c>creds CLI · in …</c> — never "An agent".
    /// </remarks>
    internal const string CliAgent = "creds CLI";

    /// <summary>
    /// What <c>creds --version</c> prints, in <c>creds-mcp</c>'s form. <c>0.0.0</c> is the project's own
    /// version (CredsCli.csproj) and what a run that is not a tag stamps: no release carries it.
    /// </summary>
    private static string VersionLine =>
        AgentRelay.Version == "0.0.0" ? "creds 0.0.0 (not a release build)" : $"creds {AgentRelay.Version}";

    /// <summary>One diagnostic line on stderr, in the form the broker client's own notes use (<see cref="StderrNote"/>).</summary>
    private static void Note(string message) => StderrNote.Write(message);

    /// <summary>
    /// This login's Remote Bridge is the only endpoint, and it did not answer as a CredsForDevs window: its door refused the key the note
    /// names (the bridge was reopened, so the listener and its key are new) or it is gone. Saying "not enabled" or "no window" here would
    /// send the person to the wrong switch (change 11.1, S1).
    /// </summary>
    private static int BridgeDidNotAnswer(BrokerContract contract)
    {
        Note("the Remote Bridge of this server did not accept the call: it was closed or reopened since this login learned of it. Open the Remote Bridge to this server again in VS Code.");
        return contract.Exit("brokerUnreachable");
    }

    /// <summary>
    /// The general WSL relay: the whole call goes to the Windows binary. One that cannot be started is a missing tool, and
    /// the note says where the extension keeps creds.exe (#196) — the same sentence as <c>creds config</c>'s.
    /// </summary>
    internal static int RelayToWindows(Func<IReadOnlyList<string>, int> relay, string[] args, BrokerContract contract, Action<string> note)
    {
        try
        {
            return relay(args);
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            note(WslInterop.CredsCouldNotStart(e.Message));
            return contract.Exit("toolMissing");
        }
    }

    private static async Task<int> Main(string[] args)
    {
        TextOutput.UseUtf8(); // before anything is written (#530)
        var contract = BrokerContract.Current;

        // Inside WSL the broker's loopback belongs to Windows, not to this VM, so the whole call
        // goes to the Windows binary and its streams come back. Before anything else, because
        // even argument errors should be reported by the side that will handle the request.
        // `relay` is the one verb that must stay on this side: it IS the Linux end of the
        // bridge, and handing it to Windows would start a listener in the wrong kernel.
        // `config` is the other exception, for a different reason: relayed as typed, its key would sit
        // in two command lines. ConfigRelay reads the key on this side and hands it over on stdin.
        // `--version` too: the question is which build THIS file is, and creds.exe would answer for itself.
        var staysHere = args.Length > 0 && args[0] is "relay" or "--version";
        var isConfig = args.Length > 0 && args[0] == "config";
        if (isConfig && WslInterop.ShouldRelayHere())
        {
            return await ConfigRelay.RunAsync(args, contract, ConfigRelaySeams.ForThisMachine(Note), ConfigRelay.ProbeTimeout);
        }

        if (!staysHere && WslInterop.ShouldRelayHere())
        {
            return RelayToWindows(WslInterop.Creds.Relay, args, contract, Note);
        }

        // Who is asking, for the window's consent modal and audit line: this binary's own label,
        // the session id an agent's shell inherits, and the working folder's name. A label the
        // window strips, caps and decides nothing with — see CallerIdentity. Plus the title of the
        // Claude Code tab whose shell ran this, read now: one run is one call (issue #136).
        var caller = CallerIdentity.Current(CliAgent) with { TabTitle = CallerIdentity.TabTitleSource()() };

        switch (CommandLine.Parse(args))
        {
            case Request.Help help:
                Console.Out.WriteLine(help.Text);
                return 0;

            case Request.Version:
                Console.Out.WriteLine(VersionLine);
                return 0;

            case Request.Failed failed:
                Note(failed.Message);
                return contract.Exit("usage");

            case Request.Use use:
                return await RunAsync(use, contract, caller);

            case Request.ReadConfig config:
                return await ReadConfigAsync(config.Source, contract);

            case Request.Relay relay:
                return relay.Listen
                    ? await AgentRelay.RunAsync(contract)
                    : await RelayPipe.RunAsync(contract);

            default:
                return contract.Exit("brokerFailure");
        }
    }

    /// <summary>
    /// A token or an alias — whichever the second argument turns out to be.
    /// </summary>
    /// <remarks>
    /// The token format is strict and self-identifying (<c>&lt;digits&gt;.&lt;base64url&gt;</c>),
    /// and the alias grammar deliberately excludes a dot, so one string can never be both. That
    /// is what lets <c>creds ssh 4242.abc -- x</c> and <c>creds ssh prod-db -- x</c> be the same
    /// command rather than two.
    /// </remarks>
    private static async Task<int> RunAsync(Request.Use use, BrokerContract contract, CallerRecord caller)
    {
        if (use.Verb == "ls")
        {
            return await ListAsync(contract);
        }

        var wireVerb = CommandLine.WireVerb(use.Verb);
        var route = contract.RouteFor(wireVerb);
        if (route is null)
        {
            Note($"this build has no route for \"{use.Verb}\".");
            return contract.Exit("usage");
        }

        var token = GrantToken.Parse(use.Token);
        return token is not null
            ? await CallWithTokenAsync(token, route, wireVerb, use.Payload, contract, caller)
            : await CallWithAliasAsync(use.Token, contract.AliasRoute(wireVerb)!, wireVerb, use.Payload, contract, caller);
    }

    private static async Task<int> CallWithTokenAsync(
        GrantToken token,
        string route,
        string wireVerb,
        string? payload,
        BrokerContract contract,
        CallerRecord caller)
    {
        using var client = BrokerClient.Create(contract);

        // Before the token leaves this process: a closed window frees its port, and the OS
        // reissues port numbers.
        if (!await client.IsOurBrokerAsync(token.Port))
        {
            Note(
                "no CredsForDevs window is listening for this token — the VS Code window that "
                    + "shared it has closed or reloaded. Ask the human to share the credential again.");
            return contract.Exit("brokerUnreachable");
        }

        return await SendAsync(
            () => client.PostAsync(token, route, RequestBody(wireVerb, payload, caller)),
            wireVerb,
            contract);
    }

    /// <summary>
    /// A call that names its entry. No token is sent, and none comes back.
    /// </summary>
    /// <remarks>
    /// Every live window is tried, because a name is enabled in the window that holds the entry
    /// and the person need not know which one that is. A window that does not have the name
    /// answers 404, which is also what it answers for a name it does have but has not enabled —
    /// deliberately, so this cannot be used to enumerate what exists.
    /// </remarks>
    private static async Task<int> CallWithAliasAsync(
        string alias,
        string aliasRoute,
        string wireVerb,
        string? payload,
        BrokerContract contract,
        CallerRecord caller)
    {
        if (!AliasName.IsValid(alias))
        {
            Note($"\"{alias}\" is neither a grant token nor a valid alias. {AliasName.Rule}");
            return contract.Exit("usage");
        }

        // On a Remote-SSH host there are no endpoint files: they live on the laptop at the other
        // end of the bridge. The forwarded socket IS the endpoint, and there is exactly one, so
        // discovery is skipped rather than made to fail and then be worked around.
        var bridgedHere = BrokerClient.BridgedEndpoint();
        var endpoints = bridgedHere is { } bridged
            ? [bridged]
            : Endpoints.Read(Endpoints.DirectoryHere());

        if (endpoints.Count == 0)
        {
            Note(
                "no CredsForDevs window is running, or none has been used yet this session. Open "
                    + $"VS Code, or set {Endpoints.DirectoryOverrideVariable} if your install is not in the usual place. "
                    + $"On a remote host, {BrokerClient.SocketVariable} should name the forwarded socket.");
            return contract.Exit("brokerUnreachable");
        }

        using var client = BrokerClient.Create(contract);
        var body = AliasBody(alias, wireVerb, payload, caller);

        // A window whose process is provably gone is not dialled at all; the probe decides about the rest.
        foreach (var port in Endpoints.Live(endpoints).Select(endpoint => endpoint.Port))
        {
            if (!await client.IsOurBrokerAsync(port))
            {
                if (bridgedHere is not null)
                {
                    return BridgeDidNotAnswer(contract);
                }
                continue; // a note left by a window that has since closed
            }

            // Lost here is not "try the next window": this one may have run it.
            if (await SentAsync(() => client.PostAliasAsync(port, aliasRoute, body)) is not { } reply)
            {
                return contract.Exit("brokerFailure");
            }
            if (reply.Status == 404)
            {
                continue; // this window does not serve that name; try the next
            }

            return reply.Status == 200
                ? Report(OutcomeReader.Interpret(wireVerb, reply.Body, contract))
                : ReportError(reply.Body, contract);
        }

        Note($"no running VS Code window has \"{alias}\" enabled for the CLI. Enable it on the entry with \"Enable CLI Access\".");
        return contract.Exit("entityGone");
    }

    private static async Task<int> SendAsync(
        Func<Task<BrokerReply>> send,
        string wireVerb,
        BrokerContract contract)
    {
        if (await SentAsync(send) is not { } reply)
        {
            return contract.Exit("brokerFailure");
        }

        return reply.Status == 200
            ? Report(OutcomeReader.Interpret(wireVerb, reply.Body, contract))
            : ReportError(reply.Body, contract);
    }

    /// <summary>The window's answer, or <c>null</c> once the person was told that the connection was lost: the window closed or reloaded.</summary>
    private static async Task<BrokerReply?> SentAsync(Func<Task<BrokerReply>> send)
    {
        try
        {
            return await send();
        }
        catch (Exception e) when (LostConnection(e))
        {
            Note($"lost the connection to VS Code ({e.Message}) — the action may or may not have run.");
            return null;
        }
    }

    private static bool LostConnection(Exception e) => e is HttpRequestException or TaskCanceledException;

    /// <summary>
    /// The alias body: the name, the verb's one payload field, and the caller label — nothing else.
    /// Internal so the SET of keys is a unit test.
    /// </summary>
    internal static string AliasBody(string alias, string wireVerb, string? payload, CallerRecord caller)
    {
        var who = CallerOrNull(caller);
        return wireVerb switch
        {
            "exec" => JsonSerializer.Serialize(new AliasExecRequest(alias, payload ?? string.Empty, who), CredsJsonContext.Default.AliasExecRequest),
            "db" => JsonSerializer.Serialize(new AliasQueryRequest(alias, payload ?? string.Empty, who), CredsJsonContext.Default.AliasQueryRequest),
            _ => JsonSerializer.Serialize(new AliasRequest(alias, who), CredsJsonContext.Default.AliasRequest),
        };
    }

    /// <summary>
    /// An empty record sends no field at all, so an old window meets byte for byte the wire it
    /// always met. This binary's record is never empty — it always names itself — but the shape
    /// must hold for a record that is.
    /// </summary>
    private static CallerRecord? CallerOrNull(CallerRecord caller) => caller.IsEmpty ? null : caller;

    /// <summary>
    /// Print the names this window has enabled for the CLI.
    /// </summary>
    /// <remarks>
    /// <para>Every live window is asked, because a name is enabled in whichever window holds the
    /// entry and the person need not know which. Names are printed once even if two windows
    /// report the same one — the same entry open twice is not two entries.</para>
    /// <para>Nothing here is authenticated, and that is the owner's recorded decision: the CLI
    /// that most needs `ls` runs on a Remote-SSH host, where the registry lives on the other
    /// machine and cannot be read from disk. What it discloses is names and kinds, never an
    /// address or anything stored.</para>
    /// </remarks>
    /// <summary>
    /// Print one config file to stdout, for an application reading it at startup.
    /// </summary>
    /// <remarks>
    /// <para>Every live window is tried, exactly as an alias call does and for the same reason: a
    /// key is minted by the window holding the entry, and the person running the application need
    /// not know which one that is. A window that does not have it answers 401, which is also what
    /// it answers for a key that is not real — so this cannot be used to find out which keys
    /// exist.</para>
    /// <para>The body goes to stdout with NOTHING added: no trailing newline of ours, no banner,
    /// no progress. Whatever is printed here is parsed by a program, and a friendly extra line is
    /// a parse error somewhere else.</para>
    /// <para>The key comes from stdin or <c>CREDSFORDEVS_KEY</c> (<see cref="ConfigKeyInput"/>), never
    /// from the arguments, and it is read before any window is looked for, so a missing key is said as
    /// such rather than as "no window".</para>
    /// </remarks>
    private static async Task<int> ReadConfigAsync(ConfigKeySource source, BrokerContract contract)
    {
        var resolved = ConfigKeyInput.Resolve(source, Environment.GetEnvironmentVariable, Console.OpenStandardInput);
        if (resolved is not ConfigKey.Found { Value: var key })
        {
            Note(resolved is ConfigKey.Missing missing ? missing.Message : ConfigKeyInput.VariableNotSet);
            return contract.Exit("usage");
        }

        var bridgedHere = BrokerClient.BridgedEndpoint();
        var endpoints = bridgedHere is { } bridged
            ? [bridged]
            : Endpoints.Read(Endpoints.DirectoryHere());

        if (endpoints.Count == 0)
        {
            Note(
                "no CredsForDevs window is running, or none has been used yet this session. Open "
                    + $"VS Code, or set {Endpoints.DirectoryOverrideVariable} if your install is not in the usual place.");
            return contract.Exit("brokerUnreachable");
        }

        using var client = BrokerClient.Create(contract);
        var route = contract.ConfigReadRoutePath();

        // A window whose process is provably gone is not dialled at all; the probe decides about the rest.
        foreach (var port in Endpoints.Live(endpoints).Select(endpoint => endpoint.Port))
        {
            if (!await client.IsOurBrokerAsync(port))
            {
                if (bridgedHere is not null)
                {
                    return BridgeDidNotAnswer(contract);
                }
                continue; // a note left by a window that has since closed
            }

            var reply = await client.PostBearerAsync(port, route, key);
            if (reply.Status == 401)
            {
                continue; // this window does not hold that key; try the next
            }

            return reply.Status == 200 ? PrintConfig(reply.Body, contract) : ReportError(reply.Body, contract);
        }

        Note("no running VS Code window holds that config key. It may have been revoked, or the window that minted it may be closed.");
        return contract.Exit("denied");
    }

    /// <summary>The document, and nothing else. A banner here is a parse error somewhere else.</summary>
    private static int PrintConfig(string replyJson, BrokerContract contract)
    {
        var body = ConfigBodyReader.Read(replyJson);
        if (body is null)
        {
            Note("the window answered something this build does not understand.");
            return contract.Exit("brokerFailure");
        }

        Console.Out.Write(body);
        return 0;
    }

    private static async Task<int> ListAsync(BrokerContract contract)
    {
        var bridgedHere = BrokerClient.BridgedEndpoint();
        var endpoints = bridgedHere is { } bridged
            ? [bridged]
            : Endpoints.Read(Endpoints.DirectoryHere());

        using var client = BrokerClient.Create(contract);
        var seen = new SortedDictionary<string, string>(StringComparer.Ordinal);
        var reached = 0;

        // A window whose process is provably gone is not dialled at all; the probe decides about the rest.
        foreach (var port in Endpoints.Live(endpoints).Select(endpoint => endpoint.Port))
        {
            if (!await client.IsOurBrokerAsync(port))
            {
                continue;
            }
            BrokerReply reply;
            try
            {
                reply = await client.GetAsync(port, contract.ReadRoute("aliases", "/v1/aliases"));
            }
            catch (Exception e) when (LostConnection(e))
            {
                continue; // it closed since the probe
            }
            reached += 1;
            if (reply.Status != 200)
            {
                continue;
            }
            var list = JsonSerializer.Deserialize(reply.Body, CredsJsonContext.Default.AliasListResponse);
            foreach (var entry in list?.Aliases ?? [])
            {
                seen[entry.Name] = entry.Kind;
            }
        }

        if (reached == 0 && bridgedHere is not null)
        {
            return BridgeDidNotAnswer(contract);
        }
        if (reached == 0)
        {
            Note("no CredsForDevs window is running here.");
            return contract.Exit("brokerUnreachable");
        }
        if (seen.Count == 0)
        {
            Note("no entry is enabled for the CLI yet — use \"Enable CLI Access\" on one in VS Code.");
            return 0;
        }

        foreach (var (name, kind) in seen)
        {
            Console.Out.WriteLine($"{name}	{kind}");
        }
        return 0;
    }

    /// <summary>The token body: the verb's one payload field and the caller label — nothing else.</summary>
    internal static string RequestBody(string wireVerb, string? payload, CallerRecord caller)
    {
        var who = CallerOrNull(caller);
        return wireVerb switch
        {
            "exec" => JsonSerializer.Serialize(new ExecRequest(payload ?? string.Empty, who), CredsJsonContext.Default.ExecRequest),
            "db" => JsonSerializer.Serialize(new QueryRequest(payload ?? string.Empty, who), CredsJsonContext.Default.QueryRequest),
            _ => JsonSerializer.Serialize(new EmptyRequest(who), CredsJsonContext.Default.EmptyRequest),
        };
    }

    private static int Report(Outcome outcome)
    {
        if (outcome.Stdout.Length > 0)
        {
            Console.Out.Write(outcome.Stdout);
        }
        if (outcome.Stderr.Length > 0)
        {
            Console.Error.Write(outcome.Stderr);
        }
        foreach (var note in outcome.Notes)
        {
            Note(note);
        }
        return outcome.ExitCode;
    }

    /// <summary>Turn the broker's refusal into the reserved code that names it.</summary>
    private static int ReportError(string body, BrokerContract contract)
    {
        ErrorDetail? error = null;
        try
        {
            error = JsonSerializer.Deserialize(body, CredsJsonContext.Default.ErrorEnvelope)?.Error;
        }
        catch (JsonException)
        {
            // An unreadable refusal is still a refusal; the generic code below says so.
        }

        Note(error?.Message ?? "the broker refused the call");
        return ExitForError(error?.Code, contract);
    }

    private static int ExitForError(string? code, BrokerContract contract) =>
        code switch
        {
            "unauthorized" => contract.Exit("unknownToken"),
            "denied" => contract.Exit("denied"),
            "consent_timeout" => contract.Exit("consentTimeout"),
            "not_found" or "no_credential" or "not_supported" => contract.Exit("entityGone"),
            "too_many_requests" => contract.Exit("busy"),
            "tool_missing" => contract.Exit("toolMissing"),
            _ => contract.Exit("brokerFailure"),
        };
}
