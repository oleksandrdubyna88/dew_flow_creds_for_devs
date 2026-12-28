# Module — `src_mcp` (`creds-mcp`, the MCP server)

> `CredsMcp`, a .NET 10 Native AOT executable, `creds-mcp` / `creds-mcp.exe`. Entry point from the system view:
> [architecture.md](architecture.md) (*The MCP server inside WSL*, *How long a `creds-mcp` lives*). The surface
> and its switches were designed in [PLAN_mcp_server.md](PLAN_mcp_server.md), the WSL bridge in
> [PLAN_mcp_wsl_bridge.md](PLAN_mcp_wsl_bridge.md), the caller record in
> [PLAN_caller_identity_in_consent.md](PLAN_caller_identity_in_consent.md), its lifetime in
> [PLAN_wsl_bridge_outlives_its_client.md](PLAN_wsl_bridge_outlives_its_client.md) (E1 logs, E2 the server's
> lifetime, E3 the pump's). Written 2026-10-10 (E2 code round): before it, this binary was described only inside
> `architecture.md`.

## Purpose

What an AI agent talks to. An MCP client starts `creds-mcp` as its own child and speaks JSON-RPC over stdio; every
answer comes from a running VS Code window over the loopback (or, on a Remote-SSH host, a forwarded socket), and only
for entries and folders whose agent-access switches a person turned on. **It holds no credential and can obtain
none** — no response shape here has a field a secret could travel in.

Three things it does, and nothing else:

1. **Serve the protocol here** — nineteen tools over the broker routes, with the client's name and the caller
   record attached to every request (`ServeHereAsync`).
2. **Carry the session across WSL** — inside a distribution it starts `creds-mcp.exe` through interop and pumps
   stdio both ways (`WslPump`), forwarding the caller record it computed as `--caller`.
3. **End when its client is gone** — end-of-stream, a termination signal, or its parent's death, within a bounded
   time, saying which in its log: `ServerLifetime` for a server answering here, `ChildLifetime` for the pump — which
   also **stops the Windows half it started** before it goes (E3, defect B).

## Diagram

```mermaid
flowchart TB
    client["MCP client<br/>(Claude Code …)"] -- "stdio JSON-RPC" --> main["Program.Main<br/>Classify: Serve · Help · Version · Usage"]
    main -->|"inside WSL"| pump["WslPump<br/>creds-mcp.exe via interop<br/>ChildLifetime: Track · Shutdown · StopAsync"]
    main -->|"here"| serve["ServeHereAsync<br/>StdioServerTransport · ShutdownSignals · ParentWatch"]
    serve --> on["ServeOnAsync<br/>McpServer.Create(options) · owns the transport"]
    on --> life["ServerLifetime<br/>drain · cancel · deadline"]
    on --> tools["ToolsFor<br/>Tools · UseTools · FolderTools<br/>each delegate takes a CancellationToken"]
    tools --> windows["Windows<br/>Endpoints.ReadLive (dead pids skipped)<br/>Endpoints.Preferred (a session call only)<br/>ReadFromAsync · PostToAsync"]
    windows --> broker["BrokerClient<br/>health probe · linked token + ceiling<br/>LoopbackConnect (refused at once)"]
    broker -- "loopback / socket" --> window["VS Code window<br/>broker + consent"]
    on --> naming["ClientNaming filter<br/>client name, method names"]
    serve --> log["CredsLogging · HostRun<br/>(src_service_defaults)"]
```

## Core entities

| Type | What it is |
|---|---|
| `Program.Startup` (enum) | `Serve`, `Help`, `Version`, `Usage` — decided by `Classify` before anything runs; help, version and a usage error are answered on the side the person ran |
| `ServerLifetime` | Holds the SDK `RunAsync` token: end-of-stream → 1 s drain → cancel; signal or parent → cancel at once; deadline armed before the cancel → exit line, flush, `Environment.Exit`. Pure over injected tasks |
| `LifetimeSignals` (record) | The three endings as tasks: `ClientGone` (`transport.MessageReader.Completion`), `ParentGone`, `Signal` |
| `LifetimeTimings` (record) | `Drain` 1 s, `Deadline` 5 s |
| `Tools`, `UseTools`, `FolderTools` | The tool catalogue: descriptions, the body each verb composes field by field, refusals passed on in the window's words. `UseTools.Rotation` (record) is a rotation's request |
| `Windows` | Finding live windows (announcement files + health probe) and the read/post walks over them, newest first. Since 2026-10-11 both walks read through `Endpoints.ReadLive`, so an announcement whose pid is gone is never dialled; `ReadAllInAsync` / `PostInAsync` take the folder, the seam the tests point at a folder of their own |
| `SessionRule` | The tmux session name and mode as `creds_open_terminal` takes them: the alphabet (checked character by character, because a .NET end anchor matches before a final newline), the three refusal sentences, the old-window sentence, and `Echoes` (a 200 whose body does not repeat the session is an older window's plain shell). Since the change of 2026-12-06 also `start`: its sentences, the folder, id and name checks (character by character), `Normalised` (the ids in lower case, what goes on the wire), `EchoesStart` (a 200 that does not carry `start` back is a window older than `start`, which has already opened the session without Claude Code) and `IsOlderThanTheFields` (the shipped shape sentence of a window that does not know `name`, `sessionId` or `resumeIfSaved`: nothing was opened). The window checks the same rule again |
| `StartSchema` | What `tools/list` says of `start`: the parameter is a raw JSON node, so its fields are written onto the schema the SDK made, and a client can tell what this build takes before any call |
| `WindowForwarding` | The window that asked: `CREDS_WINDOW` read from the environment, and `--window <pid>` for the Windows half behind the same kind of `--help` probe as `--caller` |
| `CallerSource`, `CallerForwarding` | Who is asking: the record computed from this process's environment (or forwarded from the Linux half), the client's name from the handshake, the tab title per call |
| `ClientNaming` | An incoming message filter: names the client once, logs method names at Debug — never a body |
| `WslPump` | The Linux half of the bridge: starts the Windows half and tracks it in a `ChildLifetime`, pumps both directions, settles who ended first — three endings since E3: `ClientClosed`, `WindowsHalfClosed`, `Interrupted` (a signal or the parent's death returned the pump at once) — and stops the child through the lifetime's one killer. `HangUpBound` (the Windows half's drain + deadline, 6 s) is how long it waits for the child's stdout after the client hung up; `GraceFor` is how long the child may take to leave on its own by what ended the session |

## Entry points

- **stdio JSON-RPC** — the only way a client uses it. The 2025-06-18 `initialize` handshake and the 2026-07-28
  `server/discover` + `subscriptions/listen` one are both served by ModelContextProtocol 2.2.0.
- **`--help`** — the help text; also the probe signal the Linux half reads for `--caller` and `--window`.
- **`--version`** — `creds-mcp <version>` (the `ServerInfo.Version` source), written and flushed at once; inside WSL
  a second line, `windows half: <answer> (<executable asked>)`, where no answer reads `older than --version, or no
  answer`, an empty one `answered without a version`, a launch failure `not started`.
- **`--caller <base64url json>`** — the record the Linux half forwards; never typed by a person.
- **`--window <pid>`** — the number of the window that asked, forwarded by the Linux half beside `--caller` (either order, each once); a value that is not a positive whole number serves with no preference.

## Behaviour worth knowing

- **Cancellation reaches the window.** The SDK binds each tool delegate's `CancellationToken` to its request (and
  leaves it out of the schema). It flows through `Windows` into every `BrokerClient` call as a linked source bounded
  by the call's own ceiling, so a session that ends closes its connection at once — which is what the extension's
  abandon path (E4.S1, `requestLife.ts`) observes as a gone request.
- **A session terminal** (plan [PLAN_open_terminal_attaches_a_session.md](../todo/PLAN_open_terminal_attaches_a_session.md), S5 and S6).
  `creds_open_terminal` takes the optional `session` and `sessionMode`. `UseTools.TerminalAsync` refuses a bad name or mode
  with the plan's sentences before anything is posted, composes the body field by field (the entry, then `session` and `sessionMode`
  only when they were sent, then the caller), and turns a 200 whose body does not echo the session into the old-window failure
  (`SessionRule.OldWindowError`), because an older window opens a plain shell and still answers 200. A call without `session` is the old
  call, byte for byte. With `start` (a `JsonNode`, so that the rule and not the SDK refuses a start that is no object) the body also carries `start`
  in its normalised form, and a 200 without the same `start` in it is `OldWindowStartError`. The tool's description (plan §6.5) is part of `contract/mcp-tools-v1.json`; it says that a name cannot begin with `-`, and that
  `opened` means the editor created the terminal, not that ssh started, connected or that tmux attached (a launch failure shows in that terminal; a later failure closes the tab with ssh's exit code).
- **Ending a session.** `creds_end_session` takes `entry` and `session` (the same name rule, refused before any post) and posts to the action
  `endSession`. The window's `outcome` is passed on as it came; a consent that was not given (`consent_timeout`, or `denied` with the window's own
  sentence `GrantNotAllowed`, held to `GRANT_NOT_ALLOWED` of the extension by a test) is the outcome `declined`; any other refusal is the error it
  is; `denied` and `not_supported` carry the word that a window older than the tool may be the reason. A 200 that does not repeat the session is a failure that says the session
  may or may not have ended.
- **The window that asked** (S6). The extension sets `CREDS_WINDOW=<its pid>` in its window's terminals. For a terminal call with `session`
  (`UseTools.WindowFor`) and for `creds_end_session` only, `Windows.PostInAsync` puts the live announced window with that pid first (`Endpoints.Preferred`) and keeps
  the others in their order; `creds_list` and every other call walk as before. A missing, dead or malformed value (`Endpoints.WindowFrom`
  reads plain digits only) gives today's order, and the choice is no permission: a window that does not hold the entry answers
  `not_found` and the walk goes on. In WSL the Linux half reads the variable from its own environment and passes `--window <pid>` after one
  `--help` probe, shared with `--caller`; an old `creds-mcp.exe` is started without the flag and the log says so once. The Windows half's
  start line says that a window number arrived and never the number.
- **A crashed window costs nothing** (2026-10-11,
  [PLAN_stale_endpoint_files_slow_every_refusal.md](PLAN_stale_endpoint_files_slow_every_refusal.md)). The walks skip
  an announcement whose pid is gone, and the probe's connect is refused at once on Windows (`LoopbackConnect`) instead
  of after the SYN retransmissions, about 2 s per closed window before. Measured on the reporting machine: 35
  announcements, 34 of closed windows, turned a refusal into 68 s. The diagnostic `Announced()` still counts every
  file, so "no window answered" and "no window is running" stay two different sentences.
- **The parent watch is off** for the Windows half of the bridge (`CREDS_RELAYED_FROM_WSL` — its parent is the
  distribution's session-long `wsl.exe`), for a process started with ppid 1, and with `CREDS_MCP_NO_PARENT_WATCH=1`.
  The variable reaches the Windows half only because the bridge names it in `WSLENV` (E3: environment variables do
  not cross interop on their own, and until then the Windows half watched that `wsl.exe` — seen in the end-to-end log);
  the person's own `WSLENV` is kept, any entry of theirs for that variable replaced by the bare name.
- **The pump stops the Windows half (E3, defect B).** Until 2026-10-10 the Linux wrapper died from Claude Code's exit
  SIGINT by the default disposition, and its `ProcessExit` hook — the only thing that stopped the Windows half — never
  ran. Now its child is held by a shared `ChildLifetime` ([module_service_defaults.md](module_service_defaults.md)):
  a handled signal or the parent's death returns `PumpAsync` at once (`Interrupted`); the child's stdin is closed and,
  for a **signal**, its tree is killed at once — Claude Code 2.1.296 follows SIGINT with SIGTERM after 100 ms and
  SIGKILL about half a second later (measured), so any grace would be a grace that never ends in a kill, and a
  Windows half still in defect A (a stale install) would outlive the session as before; killing the `/init` interop
  proxy ends the Windows half (measured). A lost parent or a client that hung up gives the child 2 s to leave on
  its own; a child that closed its own stdout gets 5 s — unless a signal has been recorded by then, which gives none
  whatever the pump's own ending was. After a hang-up the pump waits for the child's stdout at most
  6 s instead of forever (the second half of defect B), and says so when the wait begins. A child the lifetime could
  not end answers with exit code 1 and a Warning rather than the exception `Process.ExitCode` throws. Exit code: the child's, or 128 + n after a signal, with the
  reason (`signalled`, `parentGone`) in the exit line; a backstop exits the process through the same forced exit as
  the server's deadline if the wrapper has not ended `grace + 2 s` after the shutdown began.
- **The Windows half dies with the wrapper even when the wrapper runs no code (E6, defect D).** The `ChildLifetime`
  above needs the wrapper to run to stop the child. Defect D is the case it misses: a process-tree terminator SIGSTOPs
  the `/init` interop proxy (only SIGSTOP stops it — it ignores SIGTSTP/SIGTTIN/SIGTTOU and blocks SIGINT) and then
  SIGKILLs the wrapper, so nothing of ours runs, and a stopped proxy forwards no end-of-stream — its Windows half, which
  exits on end-of-stream since defect A, leaks. So the Windows half is launched through `setpriv --pdeathsig KILL --`
  (`WindowsBridge.StartPiped`, [module_service_defaults.md](module_service_defaults.md)): the proxy carries
  `PR_SET_PDEATHSIG(SIGKILL)`, so the kernel ends it the instant the wrapper dies — SIGKILL ends even a stopped
  process — with no cooperation from the wrapper or the proxy. When no compatible `setpriv` is found in the trusted
  system directories the guard is off and the pump logs one WARNING at startup naming the real reason — setpriv not
  found in the trusted system directories, or present but lacking `--pdeathsig` (util-linux < 2.33 / busybox), or the
  `CREDS_NO_PDEATH_GUARD=1` off switch. The guarded child is
  forked on one dedicated long-lived thread, because `PR_SET_PDEATHSIG` fires when the forking thread exits and .NET
  forks on a pool worker that retires — a thread-scope backstop measured in RESULTS. Measured in
  research/RESULTS_wsl_bridge_orphans.md, *Defect D*. **Result on the real machine (2026-10-16):** one day after
  creds-mcp 0.10.3 was installed, with no restart, there were 0 orphans and 0 stopped proxies (RESULTS, *The one-day
  count after E6*) — one day on one machine. The real-bridge itest's `stopped` ending was not run end to end (the
  plan's open tail), and a sub-millisecond window between the fork and `setpriv`'s `prctl` is not guarded.
- **Logs.** A serving run writes `creds-mcp` (or `creds-mcp-wsl`) files through
  [module_service_defaults.md](module_service_defaults.md): start, client name, method names at Debug, why it
  stopped, the exit line once. Never argv values, environment values, the caller record, bodies or tool data.
- **stdout is the protocol.** Nothing but the transport writes to it while serving; the console sink is stderr.
- **A Remote Bridge's note (change 11.1, S1; `src_broker_client/src/BridgeNote.cs`).** On a server, `creds-mcp` (and `creds`) use,
  in this order: the socket that `CREDS_BROKER_SOCKET` names (the released road's pasted setup block), then the newest usable note in
  `~/.creds-for-devs/bridge/`, then the local windows' announcements. A note is used only when its folder is 0700 and the note 0600,
  its port is in range, its key is 1 to 256 base64url characters, and a connect to its socket succeeds within 2 s; any other note is
  passed over. Every call through a note says the listener's port in `Host` and its key in `X-Creds-Bridge`. A running `creds-mcp`
  reads the note again on its next call, so a reconnect's new socket is found with no restart. While the extension's new bridge flow is
  off (`bridgeFlowSwitch.ts`), no note is written and nothing here changes.

## External dependencies

`ModelContextProtocol` 2.2.0 (the stdio transport and server; its EOF-with-listen behaviour is upstream
csharp-sdk#1914, worked around by `ServerLifetime`), `src_broker_client` (discovery, health probe, wire contract,
WSL interop — shared with `creds`: [module_broker_client.md](module_broker_client.md)), `src_service_defaults` (logging, `ShutdownSignals`, `ParentWatch`,
`ChildLifetime`).

## Tests

`src_mcp/tests` (MTP executable `CredsMcp.Tests`): the tool bodies and refusals, the catalogue, caller forwarding,
the pump on streams, the start/exit log lines with a secret marker grepped out — and E2's lifetime tier: the built
binary given a captured Claude Code 2.1.289 session (`fixtures/`) must exit within 10 s of EOF with a listen open; a
stub window holding a POST must see the connection close before `drain + deadline`; a server started through
`cmd /c` / `sh -c` must exit when that intermediary is killed; plus in-process twins (`ServeOnTests`,
`ServerLifetimeTests`, `ToolCancellationTests`). E3's pump tier: `WslPumpTests` on streams (the two old endings, the
bounded wait after a hang-up, a shutdown returning the pump at once — also mid-wait), `WslPumpRunTests` in-process
against a script standing in for `creds-mcp.exe` (a signal, a lost parent, a hang-up on a child that never closes
stdout, a child that answers and leaves, a child that leaves on end-of-stream; `GraceFor`'s three answers), and
`WslPumpHostTests` on Linux and macOS: the BUILT binary on the pump path (`WSL_DISTRO_NAME` set, no WSL anywhere) with
a stubborn child — SIGINT, SIGTERM and SIGHUP each end it with 128 + n and the child dead after the `SigIgn` check,
and a hang-up ends it within the bound. The node harness `src_vs_code/scripts/creds-mcp-itest.cjs` drives
the real binary against real window code ([module_tests.md](module_tests.md)).
