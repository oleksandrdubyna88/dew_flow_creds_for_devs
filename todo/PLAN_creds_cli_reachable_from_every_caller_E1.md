# PLAN — `creds` reachable from every caller, E1: the Linux `creds` inside WSL finds `creds.exe` through a pointer file

> Status: **E1.1–E1.3 built on the branch `feat/creds-cli-reachable`, 2026-12-06, not released; of E1.4 the crossing check is done, the
> vault-value checks, the code review and the release are open (§9).** Stories of epic E1 of
> [PLAN_creds_cli_reachable_from_every_caller.md](PLAN_creds_cli_reachable_from_every_caller.md) (§5.5, §9, §10.1, `## Epics` E1; F8, M5, O7).
> Scope: `src_broker_client/src` (`WslInterop.cs` and a new unit for the pointer) and its tests, `src_cli/src` (`CommandLine.cs`, `ConfigRelay.cs`, `Program.cs`) and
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

**Where the pointer is.** `<config home>/creds/windows-binary`. The config home is `XDG_CONFIG_HOME` when that is an
absolute path, else `$HOME/.config` when `HOME` is an absolute path. A relative `XDG_CONFIG_HOME` is ignored, as the
XDG specification says. With neither absolute there is no pointer rung and no note. The directory and file names are
constants, and the reader, the setup command, the sentence and the help are built from the same two. **The setup
command computes the same config home by the same rule** (E1.3), so the file a person writes is the file the CLI reads.

**How it is opened: never a hang, and only a regular file.** The pointer is opened read-only with `O_NONBLOCK` (and
`O_CLOEXEC`), and then the **open descriptor** is asked what it is (`fstat`'s answer; taken with `statx` on the
descriptor, whose layout is the same on x64 and arm64). Only a regular file is read. A FIFO, a socket, a device or a
directory is refused at once, with the note. A plain open of a FIFO with no writer blocks for ever, and a `creds` that
hangs is worse than one that fails. The check is on the descriptor, never on the path, so a file swapped between a
check and the open cannot pass. Links are followed: the type is the target's. The two calls are Linux calls, and
the flag values compiled in are those of x64 and arm64, the two processors the release builds for: on any other
system or processor there is no pointer rung. A Linux without `statx` ignores the pointer with the note.

**What it holds.** Text; the **first line** is the path as WSL sees it, trimmed of a trailing carriage return and
surrounding white space. Later lines are not read. At most 4,096 **bytes** are read (Linux `PATH_MAX`): a longer file
is not a pointer. The path must be **absolute** (it starts with `/`). A relative path would resolve against the
caller's working directory, where any repository could plant the binary a credential CLI then starts; the same rule
catches a Windows path written without `wslpath`.

**When it is used.** Only if it was read **and** names a runnable file: an existing **regular file** — links
followed, as the launch follows them — that **this process may execute** (`access` with `X_OK`). The kind is asked
first, by name (`statx`): `access` answers about permission bits only, and a directory's search bits and a FIFO's or a
device's execute bits all pass it. An execute bit for somebody is not enough: a mode that denies the caller is not
runnable. This check picks the binary and words the note; it is not a boundary (the launch goes by the name again). A file the caller may not execute cannot be started through interop either (a `metadata` mount
with an `fmask`), so falling through is right and the note says why.

**An absent pointer is silent.** No file, or no directory, is the state of everyone who never wrote one: resolution
falls through with no note.

**Every other failure is ignored with one note, and resolution falls through.** The cases: the file cannot be opened
or read (any error other than not-found); it is not a regular file; it holds no absolute path (empty, relative, too
long); the file it names does not exist; what it names is not a regular file (a directory, a FIFO, a device); this
process may not execute the file it names. The note names the **pointer
file** and the reason and says what the file must hold. It never prints the file's **content**: an unreadable or
mistaken file can hold anything.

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
3. The real readers, in a unit of their own beside `WslInterop.cs` (that file is at 641 lines). First the plain
   forms: a capped read, and "some execute bit is set". Then, each with its own red test: the non-blocking open with
   the descriptor's type check (red: a FIFO pointer hangs the plain read, and the test's bounded wait fails), and
   `access` with `X_OK` (red: a file of mode `0001` owned by the caller counts as runnable), and the target's kind
   asked before `access` (red: a FIFO whose execute bit is set counts as runnable). The native calls are
   `DllImport`s of `libc`, the form `AgentRelay.cs:67-69` already uses, guarded for the systems where the rung does
   not exist but the code is compiled and analysed.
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

1. **The setup command**, one constant, printed as one line (shown wrapped here). POSIX `sh`, in a subshell, so it
   neither leaves variables behind nor closes the person's shell. It is run as it stands and **asks** for the Windows
   path:

   ```sh
   ( case "${XDG_CONFIG_HOME:-}" in /*) d=$XDG_CONFIG_HOME ;; *) case "${HOME:-}" in /*) d=$HOME/.config ;;
       *) echo 'creds: neither XDG_CONFIG_HOME nor HOME is an absolute path; nothing was written' >&2; exit 1 ;; esac ;; esac;
     printf '%s' 'Windows path of creds.exe: ' >&2; IFS= read -r w;
     case "$w" in \"*\") w=${w#\"}; w=${w%\"} ;; esac;
     [ -n "$w" ] || { echo 'creds: no path was given; nothing was written' >&2; exit 1; };
     p=$(wslpath -u -- "$w") || exit 1;
     case "$p" in /*) ;; *) echo 'creds: wslpath did not answer an absolute path; nothing was written' >&2; exit 1 ;; esac;
     d=$d/creds; mkdir -p "$d" && t=$(mktemp "$d/windows-binary.XXXXXX") || exit 1;
     if printf '%s\n' "$p" > "$t" && mv -f "$t" "$d/windows-binary"; then :; else rm -f "$t"; exit 1; fi )
   ```

   - **The same config home as the reader** (§4): a relative `XDG_CONFIG_HOME` falls back to `$HOME/.config`, and with
     neither absolute the command stops and writes nothing.
   - **A working pointer is never truncated.** `wslpath` answers before anything is written, and an answer that is
     not an absolute path is refused. The text goes to a temporary file in the same directory, which is moved over
     the pointer (a rename within one directory) only when it is complete; a failure removes the temporary file and
     leaves the pointer as it was. A run killed between the two steps can leave one temporary file of at most a
     path's length beside the pointer; nothing reads it, and the next successful run does not remove it.
   - **The Windows path is data, never part of the line.** A path pasted into a quoted place in the line ends the
     quotes at its first apostrophe (a folder named `O'Brien`), and the rest is read as shell. So the line prompts on
     stderr, takes one line of input with `IFS= read -r` (no word splitting, no backslash reading) and gives it to
     `wslpath` as one quoted argument after `--`, so a leading dash is not an option. One pair of double quotes
     around the whole is dropped: Explorer's *Copy as path* adds it, and no Windows path holds a double quote. An
     empty answer stops the line before `wslpath` is asked. The README, the help and the sentence show this one
     form, and the tests run it.
2. `CredsCouldNotStart` leads with the pointer and that command, and keeps what it says today: the launcher's
   reason, the button's name, where the extension keeps the file, the override variable's **name** (never its value),
   the Windows PATH. It stays a sentence: it reads no file.
3. `CommandLine.HelpText` (`src_cli/src/CommandLine.cs:183`) gains the WSL sentence with the three rungs **and the
   setup command itself**: where the pointer is, is half of what a person needs. Its marker
   is the pointer's path below the config home, `creds/windows-binary`, a constant whose **value** is a contract with
   E2's stale check, pinned the way `ConfigStdinMarker` is (`:181`, `ConfigCommandTests.cs:92-93`).
   **E2 must ask the Linux half with `CREDS_RELAYED_FROM_WSL` set** (§2): unmarked, the call is relayed and a new
   Windows half answers for an old Linux half. Written into the parent's §5.5 step 2.
4. `src_cli/README.md`, the WSL paragraph (`:128-134`): the three rungs, the command, and that the file is
   user-owned and needs no `sudo`. It names no cli version: a Linux half that reads the pointer names the pointer in
   its could-not-start sentence, and an older one does not. The extension writes the file in a later release (E2).
5. `research/architecture.md`: the broker-client row (`:478`) and §The MCP server inside WSL, *The Windows half does
   the finding* (`:573`) — the pointer is told, not guessed. The remarks at `WslInterop.cs:58-62` and `:542-547`.
   The two modules get their own documents, `research/module_cli.md` and `research/module_broker_client.md` (there
   were none): the resolution, its callers, its rules, each with a diagram; `research/README.md` lists them.

### E1.4 — the checks on this machine, the release, and the published artefact

1. **The crossing, changing nothing on the owner's machine.** The branch's Linux `creds`, with
   `CREDS_WINDOWS_BINARY` unset, a `PATH` without `/usr/local/bin` and without any `/mnt/` entry, and
   `XDG_CONFIG_HOME` at a scratch folder: (a) with no pointer `creds --help` exits 99 and the sentence names the
   pointer and the command; (b) after the setup command is run against the scratch folder it prints the Windows
   half's help, exit 0; (c) with the pointer's target replaced by a missing path it prints the note once and exits
   99. This proves a start and a crossing. It reads nothing, so it is **not** the delivery check.
2. **A config scenario before the release: the built Linux CLI reads a vault value.** The branch's Linux `creds`,
   published the way the release publishes it (the AOT `linux-x64` build, where the native calls of §4 run as the
   release runs them), finds the Windows `creds.exe` by the pointer alone and runs `creds config` against it and a
   live window. Its stdout must be the config document of the entry the key names. The record is the exit code, the
   byte count and a hash, never the document. The key is one the owner minted for a test config entry: the agent
   prepares the command and the owner supplies the key. The release does not start without this record.
3. The parent's status and §7 (M5) updated; then the pull request, release-please's cli pull request and the tag with
   assets. The commit that carries `src_cli/**` is `feat(cli)`: that is what makes the release a minor. It touches no
   `src_mcp/**` file, so no mcp release is proposed.
4. **The published artefact, after the release.** The Linux `creds` of the GitHub release, as a consumer gets it (the
   copied one-liner, which checks the checksum), repeats step 2 inside `Ubuntu`: the pointer, `creds config`, a vault
   value. An artefact that only answered `--help` has not been checked.
5. **The owner's hand check (the epic's done-when):** with the released Linux `creds` installed and the root symlink
   set aside, the setup command makes `sh -c 'creds config …'` and `coai providers` inside `Ubuntu` read the vault.

## 6. Tests

Every row is watched failing with an assertion message before its code: a new function starts as a stub that
compiles. `BrokerClient.Tests` and `CredsCli.Tests` run on Linux, macOS and Windows (`ci-clients.yml:54`), so the pure
tests name no host path. The real-reader tests run on Linux only (the rung is Linux-only, §4) and the command tests
wherever the box of T16 can be made; each skip says why. They keep their files in an owned scope (the test leftovers guard). The
rung's tests live in a new `WindowsPointerTests` beside `WslInteropTests`, and the real readers' in
`WindowsPointerFilesTests`.

| # | Guarantee | Where | Story |
|---|---|---|---|
| T1 | A non-empty override wins and the pointer is not read; an empty one falls through to the pointer | `WslInteropTests`, pure `Resolve` | E1.1 |
| T2 | A pointer holding a runnable absolute path is used, with no note; a trailing `\n` or `\r\n` is trimmed; only the first line counts | same | E1.1 |
| T3 | An absent pointer falls through to the bare name with **no** note | same | E1.1 |
| T4 | An unreadable pointer; an empty, relative, Windows-form or over-long one; one naming a missing file; one naming a non-executable file: each falls through with one note that names the pointer file and the reason and never the content | same | E1.1 |
| T5 | `PointerPath`: an absolute `XDG_CONFIG_HOME`; an empty, unset or relative one falls back to `HOME`; no absolute `HOME` gives none | same | E1.1 |
| T6 | `WslInterop.Creds` has the pointer; `WslInterop.CredsMcp` has none, and a resolution with no pointer path never calls the reader | same | E1.1 |
| T7 | The real readers: a pointer in an owned folder is read; mode `000` is unreadable (skipped as root, with the reason); `0755` is runnable, `0644` and a directory are not | same, Linux | E1.1 |
| T7a | **A FIFO pointer is refused at once, with the note, and never hangs**: the read answers inside a bounded wait; a directory and a link to a FIFO are refused the same way — **red on the plain read (the wait runs out)** | same, Linux | E1.1 |
| T7b | **A target whose mode denies the caller is not runnable**: mode `0001`, owned by the caller (skipped as root, with the reason) — **red on "some execute bit"** | same, Linux | E1.1 |
| T7c | **A target that is not a regular file is not runnable**: a FIFO whose execute bit is set, a link to it, a directory; a real pointer naming such a FIFO is ignored with the note "not a regular file" — **red on `access` alone (the FIFO reads as runnable)** | same, Linux | E1.1 |
| T8 | The same note text is written once per process | same | E1.1 |
| T9 | One resolution per launch: the piped start reads once and wraps the first read — **red on E1.1's wiring** | same | E1.2 |
| T10 | `creds config` reads once across its probe and its launch, and feeds the binary it probed — **red before the pinned bridge** | `ConfigRelayOneBinaryTests` | E1.2 |
| T11 | `CredsCouldNotStart` carries the setup command and `windows-binary`, keeps today's facts and never the override's value — **red today** | `WslInteropTests`, `WslRelayCannotStartTests` | E1.3 |
| T12 | The help carries the marker; the marker's value is pinned and is the tail of `PointerPath` — **red today**. The help carries the setup command, the constant itself — **red before the help held it** | `ConfigCommandTests`, `WindowsPointerSetupCommandTests` | E1.3 |
| T13 | **The setup command is run, not read**: in the box of T16, with an owned `HOME`, a stub `wslpath` and the Windows path typed on its input, it writes exactly the file `PointerPath` computes — with an absolute `XDG_CONFIG_HOME`, with a **relative** one (the file lands under `HOME`, nothing under the working directory), and with neither absolute it fails and writes nothing. The real reader then resolves the file it wrote. The README's copy of the line is pinned to the constant | `WindowsPointerSetupCommandTests`, in `CredsCli.Tests` | E1.3 |
| T14 | **A failed `wslpath` leaves a working pointer byte for byte and no temporary file**; an answer that is no absolute path the same; **no path typed** (nothing, an empty line, empty quotes) the same, and `wslpath` is not asked; a success replaces the pointer | same | E1.3 |
| T15 | **The typed path is data**: a path with apostrophes, with `$(…)`, backticks and `;`, with a leading dash, with outer spaces, reaches the stub `wslpath` as ONE argument after `-u --`, byte for byte, and nothing in it runs; double quotes around the whole are dropped; a path with no final newline is taken — **red on the quoted-place form (the stub was given the placeholder)** | same | E1.3 |
| T16 | **The box denies what it says**: no file of the machine, no `/mnt/c`, `/etc/passwd` or `/proc`, none of the test process's environment; a write outside the owned folder fails; a tool that was not named is not found; an endless command is ended at the bound; output past the cap is cut and reported | `ShellSandboxTests`, in `CredsCli.Tests` | E1.3 |

**The box (T13–T16).** The testing rule asks that a generated command is executed behind a boundary that denies by
default. The repository had no harness for a generated shell command (its one other use of bubblewrap,
`itestHiddenSsh.cjs`, shows a whole machine with one folder replaced), so `src_cli/tests/ShellSandbox.cs` is one:
bubblewrap with an empty read-only root, the C library's folders read-only, `sh` and the named tools each bound as
one file, one writable folder (the test's owned one), a given environment and nothing of the caller's, its own
network and pid namespaces; a wall-time bound that kills the tree; CPU, address-space and file-size limits; a cap
on kept output. Where bubblewrap is absent or cannot make a namespace the tests skip with that reason; the line is
never run unboxed.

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

- [x] M5 measured before the rung's code and recorded in the parent's §7, with what was not checked.
- [x] T1–T16 each watched failing first; the summary reports each failure message and the pass (the exceptions: §9).
- [ ] The build is 0 warnings; the three client test executables are green under the memory cap, at lowered priority
      (the broker-client and CLI executables are; the MCP one has two failures that `main` has too on this machine, §9).
- [x] E1.4's crossing check (a)–(c) run on this machine and its output recorded in the summary.
- [ ] E1.4's config scenario read a vault value through the built Linux CLI **before** the release, and the published
      artefact read one **after** it; both records are in the pull request or the release summary.
- [x] `src_cli/README.md`, `research/architecture.md`, `research/module_cli.md`, `research/module_broker_client.md`,
      `research/module_tests.md` and the two remarks in `WslInterop.cs` say what the code does. **Not done:** the two
      new diagrams were not rendered by a machine (§9).
- [ ] `review_code` over the committed diff; every finding resolved; verdict and reviewer count reported. (The gate
      passed on `0faa0eda` with six findings, all accepted and built: §9. The session that ran the gate keeps its record.)
- [ ] `plan-lifecycle.mjs` and `pin-check.mjs` pass. The parent's status says E1 is built; this document promotes with
      the parent.

## 9. What was built and seen, 2026-12-06 — and what is open

**Seen.**

- **M5.** From `Ubuntu`, `cmd.exe` with a directory appended to its process PATH started a new `wsl.exe`: that
  session's PATH had the entry (38 entries against 37 without it). A session's interop PATH is its launcher's.
  **Not checked:** a registry write.
- **The crossing (E1.4 step 1)**, with the JIT build and with an AOT `linux-x64` build: (a) exit 99, and the sentence
  names the pointer and carries the command; (b) the command, cut from that sentence, wrote the pointer, and
  `creds --help` printed the Windows half's help, exit 0, nothing on stderr; (c) one note, exit 99, the pointer's
  content not printed. The AOT build also refused a FIFO pointer in 21 ms, a target of mode `0001` and a pointer of
  mode `000`, each with its note.

**The code gate's six findings (on `0faa0eda`), built and seen the same day.**

- **The path is data (findings 4 and 6).** The line of E1.3 as it stands above. Red first: on the quoted-place form
  every row of T15 failed with the stub `wslpath` holding the placeholder, and the three no-path rows of T14 exited 0.
  The crossing was repeated with the JIT build and a new AOT build: (a) exit 99, the sentence carries the new line
  and no longer says "in the quotes"; (b) the line, cut from the sentence, with the real Windows path typed on its
  input — bare, then inside double quotes — wrote the pointer both times, and `creds --help` then printed the Windows
  half's help; (c) as before. **Seen on this machine's WSL only:** the real `wslpath` accepts `--` before the path.
- **The target must be a regular file (finding 3).** Red first: a FIFO of mode `0755` answered "runnable", and a
  real pointer naming it resolved to it. The AOT build ignored a pointer naming such a FIFO in 36 ms and one naming
  a folder, each with the note "what it names is not a regular file".
- **The help shows the setup command (finding 5).** Red first on the constant's absence; the AOT binary's own help
  was read and holds the line.
- **The box (finding 2).** No harness for a generated shell command existed, so one was written on bubblewrap
  (§6). On this machine no boxed test skips. Its three boundary rows of T16 were watched failing against a box
  changed to deny nothing (the machine's file seen, the other folder written, `ls` found); the bound and the cap
  rows were not watched failing. **Not seen:** whether the Ubuntu leg of `ci-clients` can make the box;
  the macOS and Windows legs cannot, and skip with the reason. Before this the command tests ran on macOS too.
- **The module documents (finding 1).** `research/module_cli.md` and `research/module_broker_client.md` are new, and
  `module_tests.md` has the box. **Not done:** their two Mermaid diagrams were not rendered or parsed by a machine —
  there is no renderer here and installing one was refused. They were checked by eye against the diagram of
  `module_mcp.md`: the same node and edge forms, no keyword as a node name.

**Deviations from this document.**

- **A directory as the pointer's target now reads "not a regular file"**; before finding 3 it read "no existing
  file". It was never runnable.
- **Not watched failing:** the "not a regular file" row of the pure note test (T4): the reason's text came with the
  new kind, before the row ran.
- **The double quotes around a typed path are dropped.** No finding asked for it: Explorer's *Copy as path* gives the
  path that way, and without it `wslpath` answers a relative text that the line then refuses.

- **T13 and T14 live in `CredsCli.Tests`**, not beside the reader's tests: the bounded child launcher is linked there.
- **The setup command asks `wslpath` before it creates the temporary file** and refuses an answer that is not an
  absolute path; the first form of E1.3 tested for a non-empty file only.
- **The rung exists on x64 and arm64 only** (§4): the flag values are compiled in.
- **The AOT check linked with `gcc`**, because this machine has no `clang`; the release links with `clang`.
- **Two tests were not watched failing.** `A_creds_exe_that_cannot_start_is_told_about_the_pointer_file_first` first
  ran after the sentence was written (its CLI twin was watched failing on the same sentence). The three rows of
  `The_note_never_prints_what_the_file_holds` assert an absence, which a stub satisfies.

**Open.**

- **E1.4 steps 2 and 4, the vault value.** They need a key the owner mints. The scenario, for the built binary and
  later for the published one: in a scratch `XDG_CONFIG_HOME`, run the setup command; then, with
  `CREDS_WINDOWS_BINARY` unset and a `PATH` without `/usr/local/bin` and without any `/mnt/` entry, write the key and a
  newline to the stdin of `creds config -`. Record the exit code, the byte count and a hash of stdout.
- **The MCP test executable** fails two tests of `ParentWatchProcessTests` on this machine, at `af2a7d20` (the
  code of `main`) as well: they start their host without the step that keeps it off the WSL pump. `main`'s tip of
  2026-12-06 (`7dc70f04`) has the same client code, file for file; in CI its three legs ran the MCP executable with
  0 failed of 179 and neither test skipped. A WSL-only failure. Not E1's, and not fixed here; E1 changes no
  `src_mcp` file.
- **The pull request and the release**, and a first CI run to read for the boxed tests' skips.
