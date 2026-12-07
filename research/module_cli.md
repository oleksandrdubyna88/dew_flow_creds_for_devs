# Module — `src_cli` (`creds`, the terminal client)

> `CredsCli`, a .NET 10 Native AOT executable, `creds` / `creds.exe`. Entry point from the system view:
> [architecture.md](architecture.md) (the module map, *The MCP server inside WSL*). How to USE it — the verbs, the
> exit codes, `creds config`, `creds relay`, the WSL setup line — is [../src_cli/README.md](../src_cli/README.md),
> which stays the one place for that; this file is the module's map. What it shares with `creds-mcp`:
> [module_broker_client.md](module_broker_client.md). Written 2026-12-06: before it, this binary was described
> only in its README and in `architecture.md`.

## Purpose

What a person, a script or an agent's shell runs to USE a credential without receiving it. It holds no secret and
can obtain none: a grant token or an alias names one entry in one VS Code window, the window performs the action,
and this process prints what comes back with the remote command's own exit code.

Three things it does:

1. **One call to a window** — parse the arguments, find the window, post the request with the caller label, print
   the outcome (`Program.RunAsync`, `Outcome`).
2. **Inside WSL, hand the call to the Windows `creds.exe`** — the broker's loopback belongs to Windows, so the whole
   call is relayed through interop before its arguments are read. `creds config` is relayed differently: the key
   is read on the Linux side and crosses on stdin, never in a command line (`ConfigRelay`).
3. **`creds relay`, inside WSL** — a unix socket that carries the SSH agent protocol to the agent in the window,
   one Windows `relay-pipe` child per connection (`AgentRelay`, `RelayPipe`).

## Diagram

```mermaid
flowchart TB
    caller["a terminal, a script,<br/>an agent's shell"] --> main["Program.Main"]
    main -->|"inside WSL, verb config"| config["ConfigRelay<br/>key read here · help probe for config-key-stdin"]
    main -->|"inside WSL, any verb but relay and config"| general["RelayToWindows<br/>the arguments as they came"]
    main -->|"not inside WSL, or verb relay"| parse["CommandLine.Parse<br/>Help · Failed · Use · ReadConfig · Relay"]
    parse -->|"Relay: creds relay"| agent["AgentRelay<br/>unix socket · one child per connection"]
    config --> bridge["WslInterop.Creds<br/>override variable · pointer file · interop PATH"]
    general --> bridge
    agent --> bridge
    bridge -->|"started"| windows["creds.exe on Windows<br/>the same binary, the branch below"]
    bridge -->|"cannot start"| missing["exit 99<br/>WslInterop.CredsCouldNotStart: the pointer file and the setup line"]
    parse -->|"Help"| help["HelpText<br/>the verbs · config-key-stdin · creds/windows-binary · the setup line"]
    parse -->|"Use"| useVerb["token or alias<br/>BrokerClient · caller label"]
    parse -->|"ReadConfig"| readConfig["the config key from stdin<br/>or CREDSFORDEVS_KEY"]
    parse -->|"Relay: relay-pipe"| pipe["RelayPipe<br/>the window's agent pipe"]
    useVerb --> window["VS Code window<br/>broker + consent"]
    readConfig --> window
    pipe --> window
    useVerb --> outcome["Outcome<br/>stdout · stderr · notes · exit code"]
```

## Core entities

| Entity | What it is |
|---|---|
| `Request` | What the arguments asked for: `Help`, `Failed`, `Use(verb, token, payload)`, `ReadConfig`, `Relay` |
| `CommandLine` | The parser, the help text, and the two markers a caller probes `--help` for: `config-key-stdin`, `creds/windows-binary` |
| `Outcome` | What is printed and what the process exits with once the broker answered |
| `ConfigKey`, `ConfigKeyInput` | A config key or the sentence for why there is none; the sentence never contains a key |
| `ConfigRelay`, `ConfigRelaySeams` | `creds config` inside WSL, and what it touches outside itself |
| `AgentRelay` | The Linux half of the agent relay: the socket, its connections, their Windows children |
| `RelayPipe` | The Windows half: this process's stdin and stdout pumped to the window's agent pipe |
| `AliasName` | The grammar of an alias, mirroring the extension's; a token and an alias can never be the same string |
| `CredsJsonContext` | Every type this binary sends or reads, for the JSON source generator |

## Entry points

- **The command line.** `creds <verb> …`; `creds`, `-h`, `--help` and `help` print `HelpText` and exit 0. The verbs
  and their arguments are in the help and in the README.
- **stdin**, for `creds config -` (one line: the key) and for `relay-pipe` (the agent protocol).
- **The environment:** `CREDSFORDEVS_KEY` (`creds config`), `CREDS_WINDOWS_BINARY` and the pointer file's
  `XDG_CONFIG_HOME` / `HOME` (inside WSL), `CREDS_BROKER_SOCKET` (a forwarded socket on a Remote-SSH host), and the
  session variables the caller label reads.
- **Exit codes:** a remote command's own code passes through; the mechanism's failures use the contract's reserved
  band (89–99) with a `[creds-for-devs] ` line on stderr.

## Behaviour worth knowing

- **Inside WSL the relay comes before parsing.** Even an argument error is reported by the side that will handle
  the request. Two verbs stay on the Linux side: `relay`, because it IS the Linux end of the bridge, and `config`,
  because relayed as typed its key would sit in two command lines.
- **Where the Windows `creds.exe` is.** All three WSL roads use one bridge, `WslInterop.Creds`, which resolves the
  binary once per launch: `CREDS_WINDOWS_BINARY`, then the pointer file `creds/windows-binary` below the config
  home, then the name `creds.exe` on the interop PATH. The rules of the pointer — what is read, what is ignored
  and with which note — are in [module_broker_client.md](module_broker_client.md), *Behaviour worth knowing*.
- **A `creds.exe` that cannot be started is exit 99 and one sentence** (`Program.RelayToWindows`, and the same
  sentence from `ConfigRelay`): the launcher's reason, the pointer file, and the setup line that writes it. The
  binary does not look for the file itself: a path guessed from Linux would be a guess.
- **`creds --help` shows the pointer and how to write it.** It names the pointer file and prints the setup line,
  `WindowsPointer.SetupCommand` — the same constant the sentence and the README show. The line is run as it
  stands and asks for the Windows path of `creds.exe`; the path is read as data, so nothing in it is read as
  shell. Inside WSL `--help` is itself relayed, so it is the Windows binary's help that prints when that binary
  starts, and the sentence that prints when it does not.
- **`creds config` probes before it hands the key over.** The Windows binary is asked for its `--help`; without
  `config-key-stdin` it is refused with *update creds.exe* rather than given the key as an argument. The probe and
  the launch use one resolution of the binary (`WindowsBridge.ResolvedOnce`): the binary whose help was read is
  the binary that is fed the key.
- **One diagnostic form.** Every note this binary writes goes through `StderrNote.Write`, the form the broker
  client's own notes use.

## External dependencies

`src_broker_client` (discovery, the wire contract, the caller label, the WSL bridge and the pointer file),
`src_service_defaults` (the log of `creds relay` and `relay-pipe`), the generated contract
`contract/broker-v1.json`. No reflection-based JSON; the AOT analyzers run on every build.

## Tests

`src_cli/tests` (assembly `CredsCli.Tests`), run on Ubuntu, macOS and Windows by `ci-clients`; the scenario harness
over the built binary is `src_vs_code/scripts/creds-cli-itest.cjs` ([module_tests.md](module_tests.md)).

- `CommandLineTests`, `ConfigCommandTests`, `ConfigKeyInputTests`, `CliContractTests`, `ListCommandTests`,
  `OutcomeReaderTests` — the parser, the help's markers, the key's input, the contract tables, the outcomes.
- `ConfigRelayTests`, `ConfigRelayOneBinaryTests`, `WslRelayCannotStartTests` — the two WSL relays, the one
  resolution, the sentence for a binary that cannot start.
- `WindowsPointerSetupCommandTests` — the setup line is RUN, with the path typed on its input (an apostrophe, a
  substitution, a leading dash, double quotes, nothing at all), inside the box of `ShellSandbox`; the README and
  the help are checked to hold that very line. `ShellSandboxTests` — the box denies what it says it denies.
- `AgentRelay*Tests`, `RelayPipeEndingTests`, `RelayLogTests`, `SocketSitesTests`, `StaleWindowsProcessTests` — the
  agent relay and its process tests.
