# Module — `src_broker_client` (`CredsBroker`, what both client binaries share)

> `CredsBroker`, a .NET 10 class library compiled into `creds` and into `creds-mcp` (both Native AOT). Entry point
> from the system view: [architecture.md](architecture.md) (the module map, *The MCP server inside WSL*). The
> binaries that use it: [module_cli.md](module_cli.md), [module_mcp.md](module_mcp.md). The pointer file was
> designed in the plan `PLAN_creds_cli_reachable_from_every_caller` (epic E1). Written 2026-12-06: before it, this
> library was described only in `architecture.md`.

## Purpose

Everything a client needs to reach a VS Code window's broker, written once, so a fix is made once. It holds no
credential and can obtain none.

1. **Find the windows** — the per-window announcements (`Endpoints`, dead pids skipped), a share's token
   (`GrantToken`), a Remote Bridge's note on a server (`BridgeNotes`).
2. **Talk to one** — `BrokerClient` over the loopback port, a unix socket or a bridge, by the generated wire
   contract (`BrokerContract`), with a connect that is refused at once on Windows (`LoopbackConnect`).
3. **Say who is calling** — the caller label for the consent modal (`CallerIdentity`, `SessionTitle`).
4. **Cross WSL** — decide whether this process is the Linux half (`WslInterop.ShouldRelayHere`), find the Windows
   binary (`WindowsBridge.Resolve`, the pointer file), start it with its streams relayed and a parent-death guard
   (`WindowsBridge`, `GuardedLauncher`), and say on stderr what went wrong in one form (`StderrNote`).

## Diagram — how the Linux half finds its Windows binary

```mermaid
flowchart TB
    cli["creds, the Linux half<br/>Program.Main · ConfigRelay · AgentRelay"] --> credsBridge["WslInterop.Creds<br/>creds.exe · CREDS_WINDOWS_BINARY · pointer rung"]
    mcp["creds-mcp, the Linux half<br/>WslPump · version · caller probe"] --> mcpBridge["WslInterop.CredsMcp<br/>creds-mcp.exe · CREDS_MCP_WINDOWS_BINARY · no pointer rung"]
    credsBridge --> once["WindowsBridge.WindowsBinary<br/>resolved once per launch"]
    mcpBridge --> once
    once --> resolve["WindowsBridge.Resolve<br/>pure: values in, binary and note out"]
    resolve -->|"first: the override variable is set"| override["its value, unchecked<br/>nothing else is read"]
    resolve -->|"then: the pointer rung, creds only"| read["WindowsPointerFiles.Read<br/>open without blocking · kind of the open descriptor · at most 4096 bytes"]
    read -->|"content"| parse["WindowsPointer.Parse<br/>first line, trimmed, an absolute path"]
    parse -->|"a path"| inspect["WindowsPointerFiles.Inspect<br/>a regular file, links followed · access X_OK"]
    inspect -->|"runnable"| target["the path the pointer names"]
    read -->|"unusable"| note["one note on stderr<br/>the pointer file and the reason, never its content"]
    parse -->|"no absolute path"| note
    inspect -->|"missing · not a file · not executable"| note
    read -->|"absent: silent"| byName["last: the bare name<br/>found on the interop PATH"]
    note --> byName
    override --> launch["Relay · RelayWithInput · CaptureAsync · StartPiped<br/>GuardedLauncher: setpriv parent-death guard"]
    target --> launch
    byName --> launch
    launch -->|"creds.exe cannot start"| sentence["WslInterop.CredsCouldNotStart<br/>the pointer file and WindowsPointer.SetupCommand"]
```

## Core entities

| Entity | What it is |
|---|---|
| `Endpoint`, `Endpoints` | One window's announcement file, and the readers: `ReadLive` never returns a window whose pid is gone |
| `GrantToken` | The `<port>.<secret>` a share hands out, parsed |
| `BridgeNote`, `BridgeNotes` | A Remote Bridge's note on a server: the forwarded socket, the listener's port and its key |
| `BrokerContract` | The wire contract (routes, the reserved exit band), read from the JSON generated from the TypeScript that defines it |
| `BrokerClient`, `BrokerReply` | One HTTP exchange with a window: status and raw body |
| `CallerRecord` (from `CallerIdentity`), `SessionTitle` | Who is asking — a label the window shows and decides nothing with |
| `WslInterop` | The two bridges, the relay decision, the parent-death guard's resolution, the could-not-start sentence |
| `WindowsBridge` | One binary's bridge: its default name, its override variable, its pointer rung (or none), where its notes go |
| `WindowsPointerRung` | The three seams of the pointer rung: the pointer's path, how it is read, what its target is |
| `PointerRead` | What reading the pointer answered: `Absent`, `Content`, `Unusable(reason)` — a value, never an exception |
| `PointerTarget` | What the pointer names: `Runnable`, `Missing`, `NotExecutable`, `NotAFile` |
| `WindowsBinaryResolution` | The binary one resolution answered, and the note to write when a pointer was there and was ignored |
| `WindowsPointer` | The pointer's name, path rule, parsing, note text and the setup line (`SetupCommand`) |
| `WindowsPointerFiles` | The real readers: libc calls on Linux x64 and arm64, nothing elsewhere |
| `StderrNote`, `OnceNotes` | One `[creds-for-devs] ` line on stderr; `Once` writes each distinct text once per process |

## Entry points

- **Discovery and the call:** `Endpoints.ReadLive`, `BridgeNotes.Here`, `GrantToken.Parse`, `BrokerClient.Create` /
  `ForBridge`, `BrokerContract.Current`.
- **The caller label:** `CallerIdentity.Current`.
- **WSL:** `WslInterop.ShouldRelayHere()`, then one of the two bridges:
  - `WslInterop.Creds` — used by `creds` for the general relay (`Relay`), by `creds config` (`ResolvedOnce`, then
    `CaptureAsync` for the `--help` probe and `RelayWithInput` for the launch), and by `creds relay` (`StartPiped`,
    one Windows `relay-pipe` child per connection).
  - `WslInterop.CredsMcp` — used by `creds-mcp` for the stdio pump (`StartPiped`), `--version` and the caller
    probe (`CaptureAsync`).
- **The pointer, for a caller that must show it:** `WindowsPointer.Marker`, `WindowsPointer.SetupCommand`,
  `WslInterop.CredsCouldNotStart`.

## Behaviour worth knowing — the pointer file

**Told, never guessed.** From Linux, where the Windows `creds.exe` is can only be guessed (`/mnt/c/…`, the user's
name, the editor's build). So `creds` is told, in this order, at every launch:

1. **The override variable** (`CREDS_WINDOWS_BINARY`), when set and not empty. Its value is used unchecked and
   nothing else is read.
2. **The pointer file**, `creds/windows-binary` below `XDG_CONFIG_HOME` when that is an absolute path, otherwise
   below `$HOME/.config` when `HOME` is; with neither absolute there is no pointer path. One line: the path of
   `creds.exe` as WSL sees it.
3. **The bare name** `creds.exe`, which interop finds on the Windows PATH.

The rules, each pinned by a test:

- **Only `creds` has the rung, and only on Linux x64 and arm64** (`WindowsPointerFiles.Supported`). `creds-mcp`
  has none and never reads the file: its client's config names its Windows half.
- **Reading never hangs and reads only a regular file.** The pointer is opened with `O_NONBLOCK` and the OPEN
  DESCRIPTOR is asked its kind (`statx`), so a FIFO, a device or a directory in its place is refused at once, and
  a file swapped between a check and the open cannot pass. At most 4,096 bytes; one byte more and it is not a
  pointer.
- **The first line, trimmed, must be an absolute path.** Empty, relative, or holding a NUL: ignored.
- **What it names must be a regular file this process may execute.** The kind is asked first (`statx` by name,
  links followed, as the launch follows them): a directory's search bits and a FIFO's or a device's execute bits
  all pass `access(X_OK)`. Then `access(X_OK)`, the kernel's own answer for THIS process — an execute bit for
  somebody else is not it. This check picks the binary and words the note; it is not a security boundary.
- **No pointer is silent. A pointer that is there and cannot serve is ignored with one note** on stderr per process
  and per distinct text: the pointer file, the reason, what the file must hold — never what it holds. The launch
  goes on to the bare name.
- **One answer per launch.** A launch resolves once and uses that answer for the guard check, the start and the
  message (`PipedLaunch`); `creds config` resolves once for its probe and its launch (`ResolvedOnce`). Nothing is
  kept between launches, so a pointer rewritten is read by the next one.
- **A binary that reads the pointer says so:** `creds --help` carries `creds/windows-binary`
  (`WindowsPointer.Marker`), whose value is a contract with whoever probes for it.

**The setup line** (`WindowsPointer.SetupCommand`) is how a person writes the pointer, and it is ONE constant: the
could-not-start sentence, `creds --help` and `src_cli/README.md` show the same text, and the tests run that text.

- It is run as it stands and **asks** for the Windows path of `creds.exe`. The path is read from its input
  (`IFS= read -r`) and given to `wslpath -u --` as one quoted argument, so an apostrophe, a space or a `$` in it
  is text, and a leading dash is not an option. One pair of double quotes around the whole is dropped. An empty
  answer stops it.
- It computes the config home by the reader's own rule, so the file lands where the reader looks.
- `wslpath` answers first, an answer that is not an absolute path is refused, and the text goes to a temporary file
  in the same directory that is renamed over the pointer. A run that fails leaves a working pointer byte for byte.
- This library never runs `wslpath` itself; only the line does, in the person's own shell.

**When `creds.exe` cannot be started**, the caller prints `WslInterop.CredsCouldNotStart`: the launcher's reason,
the pointer file, the setup line, then where the extension keeps the file and the two other roads (the variable,
the PATH). The CLI exits with the contract's `toolMissing` code (99).

## External dependencies

- **libc**, on Linux only, through `DllImport`: `open`, `statx`, `read`, `close`, `access` (the pointer's readers).
  `statx` because its buffer has one layout on every processor.
- **WSL interop**: the Windows binary is started by its Linux-visible path or bare name; `WSLENV` carries the
  variables that must cross (`WslInterop.WslEnvFor`).
- **`setpriv`** (util-linux), when present: the parent-death guard of a piped child.
- **`contract/broker-v1.json`**, generated from the extension's TypeScript.
- No package beyond the .NET base library; no reflection-based JSON (`BrokerJsonContext`).

## Tests

`src_broker_client/tests` (assembly `CredsBroker.Tests`), run on Ubuntu, macOS and Windows by `ci-clients`:

- `WindowsPointerTests` — the resolution as a pure function: the order, each ignored-pointer reason and its note,
  the note never printing the file's content, one resolution per launch.
- `WindowsPointerFilesTests` — the real readers over real files in an owned folder, Linux only: a FIFO in the
  pointer's place within a time bound, a link to one, a directory, a device; a target with no execute bit, one
  whose mode denies this process, a FIFO with the execute bit set, a directory, a dangling link.
- `WslInteropTests` — the relay decision, the two bridges, the guard, the could-not-start sentence.

The setup line is RUN by `src_cli/tests/WindowsPointerSetupCommandTests` inside the box of
`src_cli/tests/ShellSandbox.cs` — see [module_tests.md](module_tests.md), *A generated shell line is run in a box*.
