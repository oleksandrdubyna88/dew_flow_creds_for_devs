# `creds` — the terminal half of CredsForDevs

A single native binary that lets anything in a terminal *use* a credential from your vault
without ever receiving it. It holds no secret and can obtain none: all it has is a grant token
naming a loopback port in the VS Code window that minted it, authorizing exactly one entry there.
The window performs the action; this process relays the request and prints what comes back.

```
creds ssh <token|name> -- uname -a     run a command on the remote host
creds terminal <token|name>            open an interactive terminal in VS Code
creds run <token|name>                 run the saved command
creds script <token|name>              run the saved script
creds db <token|name> -- "select 1"    run a query
creds env <token|name>                 export the secret into new VS Code terminals
creds vpn-up <token|name> / vpn-down   control the tunnel
creds config -                         print one config file; the key is read from stdin
creds config                           the same, with the key from CREDSFORDEVS_KEY
creds --version                        which build this file is
```

`creds --version` prints one line, `creds <version>`, and needs no vault, window or network. A release says the
version of its `cli-v*` tag; a build that is not a release says `creds 0.0.0 (not a release build)`. Inside WSL the
Linux binary answers for itself; for the Windows half, run `creds.exe --version`.

The token comes from **Share with Claude Code…** in VS Code. It stops working when that window
closes, and the first call asks the human to allow it. A name comes from **Enable CLI Access…**,
and every call by name asks. `creds` 0.7.1 and older take a name for `ssh`, `terminal` and `run` only;
the others answer there that the name is not enabled.

## Why a separate binary rather than a script

The point is to work when the editor is not the thing you are looking at — iTerm, Alacritty,
Ghostty, tmux — and to start fast enough that wrapping a command in it is not a decision. It is
.NET **Native AOT**, the same technology and the same four RIDs as the vault server
(`win-x64`, `win-arm64`, `linux-x64`, `linux-arm64`), so the repository keeps one toolchain and
one release matrix rather than gaining a language for one binary.

Two consequences of AOT that are requirements here, not details:

- **No reflection-based JSON.** `JsonSerializerIsReflectionEnabledByDefault=false` is set, so
  every payload goes through the source-generated `CredsJsonContext` and an accidental
  reflective call is a compile error rather than a crash on someone's machine.
- **The AOT analyzers run on every ordinary build**, so an incompatible pattern fails locally
  instead of on a release runner.

## The contract, and why it is a file

The protocol used to be a TypeScript module shared by its only two callers. With a second
implementation in another language it becomes a specification, so `contract/broker-v1.json` is
generated from `brokerProtocol.ts` (`npm run contract` in `src_vs_code`) and embedded here at
build time. A test on each side asserts its own tables match the file.

That check is not ceremony. A client posting `vpn-up` to a route the broker renamed, or
reporting exit 95 where the other reports 0, raises no error anywhere — it shows up as an agent
drawing a wrong conclusion in somebody's terminal, with nothing in any log to explain it. The
same class of bug was found and fixed on the Node side while this was being written.

## Exit codes

A remote command's own exit code passes through untouched, so `&&`, `||` and `$?` behave around
`creds` exactly as they would around a real `ssh`. Failures of the mechanism use a reserved band
(89–99) and always print a `[creds-for-devs]` line to stderr, so a collision with a remote code
stays legible. The band is in the contract file; nothing here defines its own.

## Windows code signing (not active yet)

The release pipeline is wired to sign `creds.exe` (the job `cli-sign` calls the shared signing workflow), but
the `cli-v*` releases stay unsigned until the owner activates a signing provider. Until then, Windows Smart App
Control can block `creds.exe` on a machine that has it on. While no provider is active, the repository variable
`ALLOW_UNSIGNED_RELEASES=true` lets a release ship unsigned, with a warning and an `UNSIGNED RELEASE` banner on
the run; it must not be removed outside the activation cutover. Once a release carries a signature, check it in
PowerShell with `Get-AuthenticodeSignature .\creds.exe`.

## Building and testing

```bash
# from the repository root; local runs use at most 8 workers, at lowered CPU priority
LP=tools/low-priority.mjs
node $LP dotnet build   src_cli/src/CredsCli.csproj -m:4 --disable-build-servers
node $LP dotnet build   src_cli/tests/CredsCli.Tests.csproj -m:4 --disable-build-servers
node $LP ./src_cli/tests/bin/Debug/net10.0/CredsCli.Tests.exe      # run the executable, never `dotnet test`
node $LP dotnet publish src_cli/src/CredsCli.csproj -c Release -r linux-x64 -o out -m:4 --disable-build-servers
```

Publishing needs the host linker — `clang` and `zlib1g-dev` on Linux, the MSVC build tools on
Windows. CI installs them; a workstation without them builds and tests fine but cannot produce
the native binary. Release binaries are built for all four RIDs by the `cli-binaries` job in
`.github/workflows/release.yml`, on a `cli-v*` tag.

## `creds config` — the key is never an argument

An application reads one config at startup with a long-lived config key (*Enable Code Access…*).
That key is **never** taken from the command line: a command line is readable by every user inside
WSL (procfs is mounted without `hidepid` by default) and by every process of the same user on
Windows, and the key lives for a year. So:

- `creds config -` reads one line from stdin — write the key and a newline, then close stdin. An
  explicit `-` with nothing on stdin is an error even when `CREDSFORDEVS_KEY` is set.
- `creds config` reads `CREDSFORDEVS_KEY`.
- `creds config <anything else>` is refused (exit 96) with one fixed sentence that never repeats
  what it was given. The process that ran it has still had the key in its command line — rotate a
  key that was ever passed that way.

`--help` carries the marker `config-key-stdin`; a caller that needs to know whether a binary reads
the key from stdin looks for it there. Inside WSL the Linux binary reads the key on its own side,
checks that the Windows `creds.exe` carries the marker, and hands the key over on its stdin — never
in either command line. A Windows binary without the marker is refused with *update creds.exe*
(exit 99) rather than given the key as an argument.

## Output is UTF-8

Whatever reads `creds` through a pipe or a file gets UTF-8 without a byte-order mark, on every system and whatever the
console's code page is, with a config's line endings as they are in the vault. This holds for every verb: the config
document, the names `creds ls` prints, the output of a command run over ssh or a database. A Windows console window is
written to as Unicode, and its code page is not changed.

Before 0.7.0 the Windows binary wrote in the console's code page: a character the page does not have arrived as `?`,
with exit code 0 (#530). WSL was affected too, because there `creds.exe` does the printing.

Update `creds` to 0.7.0 or later before you use the new .NET, Python or Scala snippets on Windows: an older one prints in
the console's code page, and those read UTF-8.

**A .NET or PowerShell program that already holds a pasted snippet has to be updated if the config is not pure ASCII.**
Those two read a program's output with the console's code page. Characters that page has, and that arrived correctly
before (`é` under 437, Cyrillic under 866), now arrive garbled, with no error. Paste the current snippet, or set the
encoding yourself: `StandardOutputEncoding = Encoding.UTF8` in .NET,
`[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)` in PowerShell. Where the system's code page and the console's are
one and the same (Chinese, Japanese, Korean and Thai Windows), this applies to a pasted Python snippet (Python below
3.15) and Scala snippet (Java below 18) too: they read with the system's page.

## Names, and where it runs

`creds ssh prod-db` works: *Enable CLI Access…* on an entry gives it a name, and the registry
holds only which entry that name points at — no token, no secret. An alias says WHICH; the
consent modal still says WHETHER, and it is rate-limited precisely because a name is not a
secret and the modal is the whole gate.

The modal also says WHO. Every body `creds` posts carries a `caller` label: **`creds CLI`**, the
first eight characters of the session id an agent's shell inherits (`CLAUDE_CODE_SESSION_ID`,
`CODEX_SESSION_ID` — or `CREDS_CALLER_SESSION` to set one by hand, which is also how to name a
Gemini session), the session's name from `~/.claude/sessions/<CLAUDE_PID>.json` when there is one,
the title of the Claude Code tab whose shell ran it (read from the last 64 KB of that session's
transcript, never from its conversation, and never when another agent's variables show it is
nested inside one), and the NAME of the working folder — never its path. A call from an agent's terminal therefore reads *creds CLI ·
session 98bf9f23 · in CoffeeBar wants to…* and one from your own reads *creds CLI · in CoffeeBar
wants to…*. The label carries no version; `creds --version` answers that. The window renders and records the label and decides nothing
with it.

Inside **WSL** the Linux binary hands the call to the Windows one through interop: no networking
to configure and nothing new listening anywhere. On a **Remote-SSH** host, *Open Remote Bridge*
holds an `ssh -R` open and leaves a note there that names the forwarded socket; this binary (0.6.0 or later) finds it by itself —
the credential stays on your laptop, the consent prompt appears there, and only output comes back.

**Where the Windows `creds.exe` is, inside WSL.** The Linux binary looks in three places, in this order, at every
launch:

1. `CREDS_WINDOWS_BINARY`, when it is set. Nothing else is read then.
2. **The pointer file** `creds/windows-binary` below `XDG_CONFIG_HOME`, or below `~/.config` when that variable is
   unset, empty or not an absolute path. It holds one line: the absolute path of `creds.exe` as WSL sees it. It is
   your own file, needs no `sudo`, and is read by every process of yours — a terminal, or an MCP server something
   else started — with no variable in anybody's environment.
3. The name `creds.exe` on the interop `PATH`.

The extension's *Install `creds` (terminal CLI)…* puts `creds.exe` in its own storage
(`%APPDATA%\Code\User\globalStorage\remsoftdev.creds-for-devs\bin\creds.exe`; Code - Insiders and VSCodium use their
own folder), which is **not** on the `PATH`. So write the pointer once: run this line in the distribution as it
stands. It asks for the Windows path of `creds.exe` — type or paste it and press Enter:

```sh
( case "${XDG_CONFIG_HOME:-}" in /*) d=$XDG_CONFIG_HOME ;; *) case "${HOME:-}" in /*) d=$HOME/.config ;; *) echo 'creds: neither XDG_CONFIG_HOME nor HOME is an absolute path; nothing was written' >&2; exit 1 ;; esac ;; esac; printf '%s' 'Windows path of creds.exe: ' >&2; IFS= read -r w; case "$w" in \"*\") w=${w#\"}; w=${w%\"} ;; esac; [ -n "$w" ] || { echo 'creds: no path was given; nothing was written' >&2; exit 1; }; p=$(wslpath -u -- "$w") || exit 1; case "$p" in /*) ;; *) echo 'creds: wslpath did not answer an absolute path; nothing was written' >&2; exit 1 ;; esac; d=$d/creds; mkdir -p "$d" && t=$(mktemp "$d/windows-binary.XXXXXX") || exit 1; if printf '%s\n' "$p" > "$t" && mv -f "$t" "$d/windows-binary"; then :; else rm -f "$t"; exit 1; fi )
```

The path is read from what you type, never from the line itself, so nothing in it — an apostrophe
(a folder named `O'Brien`), a space, a `$` — is read as shell; double quotes around it (Explorer's *Copy as path* adds
them) are dropped. The line asks `wslpath` first and replaces the file only with a complete answer, so a pointer
that works is never left empty by a run that failed. A Linux `creds` that reads the pointer names it in its `--help`
(`creds/windows-binary`), which shows this same line, as the sentence below does; an older one does not, and needs
the variable. The extension does not write this file yet.

**A pointer that is there and cannot serve is ignored, and says so once on stderr:** it is not a regular file, it
cannot be read, its first line is not an absolute path, or what it names does not exist, is not a regular file (a
folder, a FIFO, a device) or may not be executed by you. The note names the pointer file and the reason, never what
the file holds, and the search goes on to the `PATH`. No pointer at all is silent.

When `creds.exe` cannot be started the Linux binary exits 99 and prints the line above. It does not look for the
file itself: a path guessed from Linux would be a guess.

## The SSH agent inside WSL — `creds relay`

The rest of this binary crosses into Windows by re-executing itself, because a call is one short
exchange whose arguments are names. `ssh` is not that: it opens `$SSH_AUTH_SOCK` and speaks a
binary protocol over a connection it holds. A socket cannot be re-executed, and the agent is a
**named pipe** — a Windows kernel object the Linux side cannot open at all.

So `creds relay` serves a unix socket inside the distribution and gives each accepted connection
its own Windows child to carry it:

```bash
creds relay &                       # prints the export line; leave it running
export SSH_AUTH_SOCK=/run/user/1000/creds-agent.sock

ssh-add -l                          # the key, served from the VS Code window on Windows
git commit -S                       # signed by a key that is not in this filesystem
```

**Or let the extension do it:** `CredsForDevs: Set Up the WSL Agent Relay` turns on
`credSshManager.wslAgentRelay` and offers to write that export line into your `~/.bashrc`. From
then on the relay comes up whenever a key is loaded into the agent and goes down with the last
one — or with the window. The export line stays your shell's job: VS Code has one environment
namespace per window, and a Windows terminal needs the named pipe where a WSL one needs this
socket.

The private key never enters WSL. A signature asks for consent **on Windows** first, unless a window
opened in that prompt still covers it; while a window is open, any process that reaches the agent signs
with that key without asking. The address is resolved on every connection, so unloading a key and loading
another is picked up without restarting the relay.

`CREDS_RELAY_SOCKET` overrides the path; without `XDG_RUNTIME_DIR` it falls back to
`/tmp/creds-agent-<user>.sock`. A socket left by a crash is reclaimed; one a live relay is
serving is refused rather than hijacked, also through a symbolic link to it. Anything else at that path —
a file, a directory, any other symbolic link — is left as it is, and the relay says so and stops.

**It widens the reach of the agent, and that is the point to weigh.** A named pipe is reachable
by one Windows user; a unix socket is reachable by every process in that distribution running as
you. The mitigation is not the socket mode — it is that a signature still has to be allowed on
Windows: outside a window opened there, the worst a process in WSL can do is ask, visibly; while
such a window is open, it signs with that key without asking, exactly as a Windows process does.
The relay is opt-in and never starts itself.

**The relay logs to a file** (since 2026-10-09): `creds-relay-{HH-mm-ss}-{pid}.log` under a folder per
UTC day in `$XDG_STATE_HOME/creds-for-devs/logs` (or `~/.local/state/creds-for-devs/logs`) — its
start, one line per connection it carried and how that connection ended, and why it stopped. Each
`relay-pipe` it starts on Windows writes `creds-relay-pipe-…` under `%LOCALAPPDATA%\creds-for-devs\logs`.
`CREDS_LOG_DIR` moves the folder, `CREDS_LOG_LEVEL` (`verbose`, `debug`; `information` is the default and
the most it can be raised to, so the start and exit lines are always there) sets the floor, `CREDS_LOG_RETENTION_DAYS` (default 14, 0 keeps everything) the sweep. Console lines go to
stderr; stdout stays the one `export` line. No argument or environment value is ever written there.

**The relay closes what it opened** (since 2026-10-10). Each connection's `relay-pipe` is stopped the moment the
connection ends — its stdin closed (the end-of-stream it leaves on), two seconds, then its process tree — and a
termination signal (SIGINT, SIGTERM, SIGHUP, SIGQUIT; a killed `wsl.exe` delivers SIGHUP) stops every child before the
socket is removed, with the shell's exit code `128 + n`. Before that, a relay with no connections could hold dozens of
`relay-pipe` processes on Windows: `Process.Close` never closes a stdin the relay had written to.

If you set `CREDS_ENDPOINT_DIR` for a non-standard VS Code install, name it in `WSLENV`
(`export WSLENV=CREDS_ENDPOINT_DIR/p`): environment variables do **not** cross from WSL into a
Windows child on their own — measured, including from .NET's own process API.
Design records, kept in git history: [the headless CLI](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/blob/4b52b2ff454a4d393afa3b6efdcd8ddf3d84561b/research/PLAN_headless_cli.md),
[the remote broker bridge](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/blob/4b52b2ff454a4d393afa3b6efdcd8ddf3d84561b/research/PLAN_remote_broker_bridge.md) and
[the WSL agent relay](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/blob/4b52b2ff454a4d393afa3b6efdcd8ddf3d84561b/research/PLAN_wsl_agent_relay.md), including
what was deliberately NOT built and why.
