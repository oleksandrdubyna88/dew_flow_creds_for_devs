# PLAN — `creds` reachable from every caller, E1: the Linux `creds` inside WSL finds `creds.exe` through a pointer file

> Status: **plan only, nothing implemented yet, 2026-12-06.** Stories of epic E1 of
> [PLAN_creds_cli_reachable_from_every_caller.md](PLAN_creds_cli_reachable_from_every_caller.md) (§5.5, §9, §10.1, `## Epics` E1; F8, M5, O7).
> Scope: `src_broker_client/src/WslInterop.cs` and its tests, `src_cli/src` (`CommandLine.cs`, `ConfigRelay.cs`, `Program.cs`) and
> its tests, `src_cli/README.md`, `research/architecture.md`. A cli-v minor release. No extension, `src_mcp` or server change.

**Committed together with this document:** its row in `todo/README.md`. Changes to these stories are written in the
parent's `## Changes` list. This document and E1's code are written by Fable; the review is the `coai` plan and code
rounds plus the session's own review.

## 1. What E1 delivers, and what it does not

A WSL caller — a terminal, `coai-mcp`, any MCP server — reaches the Windows `creds.exe` through one fixed, documented,
user-owned file, with no variable in its environment and no root symlink. It is the smallest change that ends #196's
exit 99. E1 only **reads** that file: it writes nothing on anyone's machine. Until E2 the person runs one documented
line once. **E1 ships alone as the first release,
and #196 stays open until E2 (O7).**

## 2. What exists today — verified 2026-12-06 against `45a9f882`

- `WindowsBridge.WindowsBinary()` (`src_broker_client/src/WslInterop.cs:395-398`) answers the override variable when it
  is non-empty, else the bare name. `WslInterop.Creds` (`:81`) and `WslInterop.CredsMcp` (`:84`) are the two instances.
- **It is evaluated up to three times per launch**, deliberately uncached (`:542-544`). In `StartPiped` (`:512`): the
  guard (`WillArmParentDeath` → `WindowsBinaryResolves`, `:531`, `:552`), the start (`StartInfo`, `:414`) and the error
  sentence (`:527`). `Relay` (`:453`), `RelayWithInput` (`:474`) and `CaptureAsync` (`:574`) read it for the start and
  for their sentence (`:456`, `:477`, `:581`). A rung that reads a file there could start one binary and name another.
- **The CLI's crossings:** the general relay (`src_cli/src/Program.cs:85`, through `RelayToWindows`, `:52`), `creds
  config` (`ConfigRelaySeams.ForThisMachine`, `src_cli/src/ConfigRelay.cs:20-25`: a `--help` probe, then the launch that
  is fed the key — **two launches**), and `creds relay` (`src_cli/src/AgentRelay.cs:204`, one `StartPiped` per
  connection, `:364`). `src_mcp` uses `WslInterop.CredsMcp` only.
- **A binary that cannot start** exits 99 with `WslInterop.CredsCouldNotStart` (`WslInterop.cs:63-69`), one sentence
  shared by the general relay (`Program.cs:60`) and `creds config` (`ConfigRelay.cs:145`).
- **Inside WSL, `creds --help` is answered by the Windows half.** `Main` relays the whole call before it parses
  (`Program.cs:76-86`); only `relay` and `config` stay. So a help text read through an old Linux half shows what the
  Windows half knows. `CREDS_RELAYED_FROM_WSL` in the environment makes the Linux half answer for itself
  (`ShouldRelay`, `WslInterop.cs:128-137`).
- **Stderr notes:** the CLI writes `[creds-for-devs] <message>` (`Program.Note`, `Program.cs:34-35`). The broker client
  writes nothing to the console today.
- **A file under `/mnt/c` shows an execute bit here** (2026-12-06: `cmd.exe` is `-r-xr-xr-x`, drvfs without
  `metadata`).

**Measured on the owner's machine, 2026-12-05, from inside `Ubuntu`** (the parent's §2.4):

| Probe | Result |
|---|---|
| `where creds` (Windows) | not found |
| `HKCU\Environment\Path` value kind | `REG_EXPAND_SZ` |
| distributions (`wsl -l -q`) | `Ubuntu` only (2026-09-26: also `Ubuntu-26.04`, `docker-desktop`) |
| `Ubuntu`: `/mnt/c` entries on PATH | 28 — `appendWindowsPath` is on |
| `Ubuntu`: `command -v creds` | `~/.local/bin/creds` — the Linux half, from the one-liner |
| `Ubuntu`: `command -v creds.exe` | `/usr/local/bin/creds.exe`, a **root-owned symlink into the extension's `globalStorage`** — #196's workaround, made by hand 2026-11-04. The pointer file replaces it with a user-owned file that needs no `sudo`. |
| `Ubuntu`: `~/.config/creds`, `CREDS_WINDOWS_BINARY` | absent, unset |

## 3. Why a pointer file rather than the interop PATH, a guessed path or a variable

- The interop PATH is only as fresh as the `wsl.exe` that started the session (M5), it is off wherever
  `appendWindowsPath=false`, and it would make WSL depend on the PATH opt-in (O1).
- A path guessed from Linux — #196's first proposal, `%APPDATA%` asked of Windows and the editor folders tried in turn —
  costs a `cmd.exe` and a `wslpath` per crossing, knows only the editor builds it lists, and repeats the Linux-side
  guess `research/architecture.md` §The MCP server inside WSL rules out (*"No Linux-side guess at `/mnt/c/Users/…`"*).
  Declined (parent §10.1).
- `creds-mcp` avoided all of that with a variable in its config block. The CLI has no config block, and a variable every
  process in the distribution must carry means editing profiles, which the parent refuses (§5.4). So the Linux CLI
  learns one rung.

## 4. The rules of the rung (both cornerstone stories are held to these)

**Order.** (1) The override variable, when non-empty: it wins, and the pointer is **not read**, so a broken pointer
says nothing while an override is set. (2) The pointer. (3) The bare name on the interop PATH, as today — the root
symlink keeps working.

**Where the pointer is.** `${XDG_CONFIG_HOME:-$HOME/.config}/creds/windows-binary`: `XDG_CONFIG_HOME` when it is
non-empty and absolute, else `$HOME/.config`. A relative `XDG_CONFIG_HOME` is ignored, as the XDG specification says.
With no absolute `HOME` either there is no pointer rung and no note. The directory and file names are constants, and
the sentence, the help and the reader are built from the same two.

**What it holds.** Text; the **first line** is the path as WSL sees it, trimmed of a trailing carriage return and
surrounding white space. Later lines are not read. At most 4,096 characters are read: a longer file is not a pointer.
The path must be **absolute** (it starts with `/`). A relative path would resolve against the caller's working
directory, where any repository could plant the binary a credential CLI then starts; the same rule catches a Windows
path written without `wslpath`.

**When it is used.** Only if it was read **and** names a runnable file: an existing regular file (links followed) with
an execute bit. A file without one cannot be started through interop either (a `metadata` mount with an `fmask`), so
falling through is right and the note says why.

**An absent pointer is silent.** No file, or no directory, is the state of everyone who never wrote one: resolution
falls through with no note.

**Every other failure is ignored with one note, and resolution falls through.** The cases: the file cannot be read
(`IOException` other than not-found, `UnauthorizedAccessException`); it holds no absolute path (empty, relative, too
long); the file it names does not exist; the file it names is not executable. The note names the **pointer file** and
the reason and says what the file must hold. It never prints the file's **content**: an unreadable or mistaken file can
hold anything.

**One note per process.** The same note text is written once per process: `creds config` launches twice, and a
`creds relay` launches once per connection for hours. It goes to stderr in the `[creds-for-devs] ` form, through one
shared writer in the broker client that `Program.Note` then calls, so the CLI's form keeps one copy. Stdout is never
touched: a config document is parsed from it.

**Per binary.** `WslInterop.Creds` carries the pointer; `WslInterop.CredsMcp` carries none and never reads one (the
reason at `WslInterop.cs:32-51`: pointing one binary somewhere must not redirect the other).

**One resolution per launch (F8).** Each of `Relay`, `RelayWithInput`, `CaptureAsync` and `StartPiped` resolves once
and hands that value to its start, its guard check and its `could not start …` sentence. `WillArmParentDeath()` and
`WindowsBinary()` stay public, each one resolution of its own (`src_mcp/src/Program.cs:117`, `:248` call them on
`CredsMcp`, which reads no file). **Not cached across launches:** a pointer written or repaired while `creds relay`
runs is seen by its next connection, the reason the read was uncached before (`WslInterop.cs:542-544`).

**One resolution for `creds config`'s pair.** The binary probed for `config-key-stdin` is the binary that is fed the
key: the probe and the launch share one resolved value. With a file-read rung, two resolutions could probe a new
binary and feed an old one, which reads `-` as a key name. (No key leaks either way: it travels on stdin.)

**Trust (parent §9).** The pointer is in the trust domain of `~/.local/bin/creds` itself. It is read as data, never
evaluated by a shell, and the launch is exe + argv as before.

## 5. Stories

### E1.1 — the rung: `PointerPath`, `Resolve`, the readers, the note (cornerstone)

1. **M5 first** (parent §10.2: it gates the rung). Without a registry write: from inside `Ubuntu`, start `cmd.exe`
   with a scratch directory appended to its **process** PATH, let it start a new `wsl.exe`, and read that session's
   `PATH`; compare with this session's. It answers whether a session's interop PATH is its launcher's. Together with
   the parent's §2.5 that is M5's answer. **Not checked:** the registry-write variant (a change to the owner's user
   PATH), which stays a hand check for E3. The result is recorded in the parent's §7.
2. A pure `PointerPath` over an environment getter, and a pure static `WindowsBridge.Resolve` over the override value,
   the default binary, the pointer path and two injected readers (`readPointer`, `isRunnable`). It answers the binary
   and, when a pointer was ignored, the note. An expected failure is a value, not an exception.
3. The real readers: the capped read, and `isRunnable` (`File.Exists` and a Unix execute bit, guarded for Windows,
   where this code is never reached but is compiled and analysed).
4. The bridge instance carries its pointer and its note sink; the sink's default is the shared once-per-process stderr
   writer; tests inject both.
5. Wire `WindowsBinary()` to `Resolve`. The launches still read per call here; E1.2 fixes that with its own red test.

### E1.2 — one resolution per launch, and one for `creds config` (cornerstone)

1. RED: a bridge with a counting pointer reader that answers a different path at each read. The piped launch's start
   information, built with an armer, must read once and wrap the path of the **first** read. On E1.1's wiring it reads
   twice and wraps the second.
2. Each launch resolves at its top and passes the value down; `StartPiped` asks the shared pure check
   (`BinaryResolves`, `:556`) about that value instead of calling `WillArmParentDeath()`.
3. RED: `ConfigRelaySeams.ForThisMachine` over a counting bridge reads once across its probe and its launch. Then a
   bridge pinned to one resolved value serves both.

### E1.3 — the sentence, the help, the documents

1. `CredsCouldNotStart` leads with the pointer and the one line that writes it —
   `mkdir -p "${XDG_CONFIG_HOME:-$HOME/.config}/creds" && wslpath -u '<Windows path of creds.exe>' > "${XDG_CONFIG_HOME:-$HOME/.config}/creds/windows-binary"`
   — and keeps what it says today: the launcher's reason, the button's name, where the extension keeps the file, the
   override variable's **name** (never its value), the Windows PATH. It stays a sentence: it reads no file.
2. `CommandLine.HelpText` (`src_cli/src/CommandLine.cs:183`) gains the WSL sentence with the three rungs. Its marker
   is the pointer's path below the config home, `creds/windows-binary`, a constant whose **value** is a contract with
   E2's stale check, pinned the way `ConfigStdinMarker` is (`:181`, `ConfigCommandTests.cs:92-93`).
   **E2 must ask the Linux half with `CREDS_RELAYED_FROM_WSL` set** (§2): unmarked, the call is relayed and a new
   Windows half answers for an old Linux half. Written into the parent's §5.5 step 2.
3. `src_cli/README.md`, the WSL paragraph (`:128-134`): the three rungs, the line, and that the file is user-owned and
   needs no `sudo`. It names no cli version: a Linux half that reads the pointer names the pointer in its
   could-not-start sentence, and an older one does not. The extension writes the file in a later release (E2).
4. `research/architecture.md`: the broker-client row (`:478`) and §The MCP server inside WSL, *The Windows half does
   the finding* (`:573`) — the pointer is told, not guessed. The remarks at `WslInterop.cs:58-62` and `:542-547`.

### E1.4 — the check on this machine, then the release

1. **The agent's check, changing nothing on the owner's machine.** The branch's Linux `creds`, with
   `CREDS_WINDOWS_BINARY` unset, a `PATH` without `/usr/local/bin` and without any `/mnt/` entry, and
   `XDG_CONFIG_HOME` at a scratch folder: (a) with no pointer `creds --help` exits 99 and the sentence names the
   pointer and the line; (b) after the documented line is run against the scratch folder it prints the Windows half's
   help, exit 0; (c) with the pointer's target replaced by a missing path it prints the note once and exits 99.
   `--help` proves the crossing and asks the window nothing.
2. The parent's status and §7 (M5) updated; then the pull request, release-please's cli pull request and the tag with
   assets. The commit that carries `src_cli/**` is `feat(cli)`: that is what makes the release a minor. It touches no
   `src_mcp/**` file, so no mcp release is proposed.
3. **The owner's hand check (the epic's done-when):** with the released Linux `creds` installed and the root symlink
   set aside, the documented line makes `sh -c 'creds config …'` and `coai providers` inside `Ubuntu` read the vault.

## 6. Tests

Every row is watched failing with an assertion message before its code: a new function starts as a stub that
compiles. `BrokerClient.Tests` and `CredsCli.Tests` run on Linux, macOS and Windows (`ci-clients.yml:54`), so the pure
tests name no host path; the real-reader tests are POSIX only and keep their files in an owned scope (the test
leftovers guard).

| # | Guarantee | Where | Story |
|---|---|---|---|
| T1 | A non-empty override wins and the pointer is not read; an empty one falls through to the pointer | `WslInteropTests`, pure `Resolve` | E1.1 |
| T2 | A pointer holding a runnable absolute path is used, with no note; a trailing `\n` or `\r\n` is trimmed; only the first line counts | same | E1.1 |
| T3 | An absent pointer falls through to the bare name with **no** note | same | E1.1 |
| T4 | An unreadable pointer; an empty, relative, Windows-form or over-long one; one naming a missing file; one naming a non-executable file: each falls through with one note that names the pointer file and the reason and never the content | same | E1.1 |
| T5 | `PointerPath`: an absolute `XDG_CONFIG_HOME`; an empty, unset or relative one falls back to `HOME`; no absolute `HOME` gives none | same | E1.1 |
| T6 | `WslInterop.Creds` has the pointer; `WslInterop.CredsMcp` has none, and a resolution with no pointer path never calls the reader | same | E1.1 |
| T7 | The real readers: a pointer in an owned folder is read; mode `000` is unreadable (skipped as root, with the reason); `0755` is runnable, `0644` and a directory are not | same, POSIX | E1.1 |
| T8 | The same note text is written once per process | same | E1.1 |
| T9 | One resolution per launch: the piped start reads once and wraps the first read — **red on E1.1's wiring** | same | E1.2 |
| T10 | `creds config` reads once across its probe and its launch — **red before the pinned bridge** | `ConfigRelayTests` | E1.2 |
| T11 | `CredsCouldNotStart` names `windows-binary`, `mkdir -p` and `wslpath -u`, keeps today's facts and never the override's value — **red today** | `WslInteropTests`, `WslRelayCannotStartTests` | E1.3 |
| T12 | The help carries the marker; the marker's value is pinned and is the tail of `PointerPath` — **red today** | `ConfigCommandTests` or `CommandLineTests` | E1.3 |

**Commands** (`.agents/PROJECT.md` §Commands; every run under a memory cap, a cap hit or a timeout is a failure):
`node $LP dotnet build dew_flow_creds_for_devs.slnx -c Debug -m:4 --disable-build-servers`, then the
`BrokerClient.Tests`, `CredsCli.Tests` and `CredsMcp.Tests` executables one after another.

## 7. Not in E1

- **No write.** No pointer is written, no symlink removed, nothing installed: E2.
- **`creds --help` stays relayed inside WSL.** Answering it on the Linux side would change who reports argument errors
  (`Program.cs:69-71`); E2's probe sets the variable instead.
- **`src_mcp/src/Program.cs:58` keeps its own copy of the note form.** Pointing it at the shared writer is one line,
  and it would put `src_mcp` into a cli change. Left as it is and named here.
- **No Linux-side probe of `globalStorage`** (§3), and no cache of the resolution (§4).

## 8. Definition of Done

- [ ] M5 measured before the rung's code and recorded in the parent's §7, with what was not checked.
- [ ] T1–T12 each watched failing first; the summary reports each failure message and the pass.
- [ ] The build is 0 warnings; the three client test executables are green under the memory cap, at lowered priority.
- [ ] E1.4's check (a)–(c) run on this machine and its output recorded in the summary.
- [ ] `src_cli/README.md`, `research/architecture.md` and the two remarks in `WslInterop.cs` say what the code does.
- [ ] `review_code` over the committed diff; every finding resolved; verdict and reviewer count reported.
- [ ] `plan-lifecycle.mjs` and `pin-check.mjs` pass. The parent's status says E1 is built; this document promotes with
      the parent.
