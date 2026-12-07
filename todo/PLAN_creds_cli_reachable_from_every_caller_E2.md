# PLAN — `creds` reachable from every caller, E2: the extension sets WSL up — the Linux half, the pointer, the probes

> Status: **E2.1–E2.8 built on the branch `feat/wsl-setup-writes-pointer`, 2026-12-07, not released; the owner
> answered Q1–Q3 (§8); the hand check (§8) and cli 0.7.0's release (Q2) are open.** Stories of epic E2 of
> [PLAN_creds_cli_reachable_from_every_caller.md](PLAN_creds_cli_reachable_from_every_caller.md) (§5.5, §9, §11, `## Epics` E2; O3, O4, O7, F5, M6).
> Scope: `src_vs_code` only — an extension minor. No `src_cli`, `src_broker_client`, `src_mcp` or server change. Issues #159 and #196.

**Committed together with this document:** its row in `todo/README.md`. Changes to these stories are written in the
parent's `## Changes` list.

## 1. What E2 delivers

E1 (merged, #449) taught the Linux `creds` inside WSL one rung: the pointer file `<config home>/creds/windows-binary`,
one line holding the path of `creds.exe` as WSL sees it. Today a person writes it by running E1's setup line by hand.
E2 makes the extension write it: after **Install `creds`** on Windows — or from the Install menu later — the person picks
distributions, and for each one the extension installs the Linux half, writes the pointer with the path of the
`creds.exe` **this extension installed**, and then probes from inside the distribution the way a real `coai-mcp` would
start `creds`. A clean distribution then works with no root symlink, no variable and no hand-run line. **#196 closes on
E2 (O7)**, on the done-when of §8.

## 2. What exists today — verified 2026-12-06 against `a8ebda79`

| What | Where |
|---|---|
| The CLI button installs `creds.exe` to `globalStorage/…/bin/` and only copies the path | `installFlow.ts:40-43`; `binaryPath` `binaryInstaller.ts:64-66` |
| `globalStorageUri` holds **no version**: `%APPDATA%\Code\User\globalStorage\remsoftdev.creds-for-devs\bin\creds.exe` (the path in #196). An extension update keeps it; an *Update* of `creds` copies over the same file (`binaryInstaller.ts:148`) | `binaryIn` `binaryInstaller.ts:69-71` |
| The MCP flow asks where the agent runs, installs the Linux half with the published one-liner, asks `wslpath` | `mcpInstallTarget.ts:50-126`; `installArgv` hard-codes `creds-mcp` (`wslMcpInstall.ts:42-44`); `installedPathFrom` `:67` |
| The bounded launcher (argv, deadline, tree kill, capped stdout, typed outcome) | `runWslOutcome` `wslProcess.ts:131`, core `runWslBytes` `:154`, `collect` `:171` — **no stdin, no stderr** |
| `runWsl` (stdin, no deadline, stderr ignored) runs the MCP install today | `wslProcess.ts:45-60` |
| `translateWindowsPath` asks `wslpath -a`, bounded, one absolute line or `''` | `wslProcess.ts:237-250` |
| The SSH relay composes `/mnt/<d>/…` itself (F5) | `toWslPath` `wslRelay.ts:111-116`, called by `windowsCredsForWsl` `extension.ts:587-598`; passed to `wslRelay.start` (`extension.ts:618`, `commands/wslRelayCommands.ts:58`) and kept for restarts (`wslRelayManager.ts:130-160`) |
| The relay's readiness rows and their fix text | `whatIsNotReady` `commands/wslRelayCommands.ts:107-131`, fix `:119`, `credsIsInside` `:135-146`; `ReadinessCheck`/`whatIsMissing` `wslRelayReadiness.ts:20-46` |
| The Install menu's choices; Remove | `choicesFor` `credsInstall.ts:222-237`; `applyInstallChoice` `installFlow.ts:57-78`; `offerInstall` `extension.ts:880-892` |
| The Linux half answers `--help` itself only with `CREDS_RELAYED_FROM_WSL` set (any value) | `ShouldRelayHere` `src_broker_client/src/WslInterop.cs:145-150` |
| The help marker of a pointer-reading Linux half | `WindowsPointer.Marker` = `creds/windows-binary` (`src_broker_client/src/WindowsPointer.cs:80`) |
| **The released Linux `creds` (cli 0.6.1) has no pointer rung**: E1 is merged, not released. `bashInstall` takes the newest published release | `git tag --list 'cli-v*'` → `cli-v0.6.1` newest; `installCommand.ts:62-82` |

**Measured on the owner's machine, 2026-12-06, from inside `Ubuntu`:**

| Probe | Result |
|---|---|
| `wsl.exe -d Ubuntu --cd ~ -e sh -c 'pwd; command -v creds'` | `/home/<you>`, `/usr/local/bin/creds` — a root-owned copy from 2026-11-03. The non-login PATH has no `~/.local/bin` |
| `wsl.exe -d Ubuntu --cd ~ -e bash -lc 'command -v creds'` | `/home/<you>/.local/bin/creds` — **a different binary** from the non-login one |
| M6: `bash -lc 'creds ls >/dev/null'` | exit 0, nothing on stderr. `creds ls` reads `GET /v1/aliases` (`src_cli/src/Program.cs:381-431`), a read route with no consent modal (`brokerReadRoutes.ts:62`); with no window it exits 90 (`brokerUnreachable`), and when `creds.exe` cannot start it exits 99 (`toolMissing`, `agentCliOutcome.ts:21-31`) |
| `CREDS_RELAYED_FROM_WSL=1 ~/.local/bin/creds --help \| grep -c creds/windows-binary` | `0` — the installed release does not know the pointer |

So **M6 is answered: `creds ls`**. And the plan's second probe (non-login `sh -c`) cannot turn green in a clean
distribution: `wsl.exe -e` gets a PATH without `~/.local/bin`, and the extension edits no profile (parent §5.4). §8 asks
the owner to accept that (Q1).

## 3. Decisions in this document

1. **The pointer is written with argv only — no shell line at all.** The parent's §5.5 step 2 sends the path on stdin
   to a shell; E2 goes one step further and runs no shell for the write: `mkdir -p`, `mktemp`, `tee`, `mv -f`, each as
   `wsl.exe -d <d> --cd ~ -e <program> -- <args>`, through the one bounded launcher (E2.1), the path on `tee`'s
   **stdin**. Every argument is a path this extension computed and checked; nothing is evaluated by a shell.
2. **Where to write is asked of the login environment, then computed by E1's rule.** One constant probe,
   `bash -lc 'printf …'` of `XDG_CONFIG_HOME` and `HOME` behind a fixed marker (a greeting a profile prints cannot be
   mistaken for them), and a pure `pointerPathIn(xdg, home)` that is E1's `PointerPath` rule: an absolute
   `XDG_CONFIG_HOME`, else `$HOME/.config`, else none. A login shell, because that is the environment a terminal and an
   MCP client started from one have — the environment the reader runs in. **Two implementations of one path rule**
   (C# reader, TS writer) are pinned by a table test with E1's T5 cases and checked live by the round-trip probe (the
   reader finds what the writer wrote, or the row is red) — the testing rule's "one live check" for a two-sided
   contract. **Changed 2026-12-07 (PR #465 review):** the reader takes `XDG_CONFIG_HOME` from its own environment, and
   a program `wsl.exe -e` starts has none of what a profile exports, so when the login shell's absolute
   `XDG_CONFIG_HOME` differs from `$HOME/.config` a copy is written at `$HOME/.config/creds/windows-binary` too
   (`pointerPathsIn`); the record keeps both (`pointers`), and Remove checks and removes both. The answer is read by
   field position from its end, so a value ending with the marker text stays a value; `mv` is `mv -fT`.
3. **Mode 0600, user-owned.** `mktemp` creates the file 0600 as the distribution's default user; `tee` keeps the mode
   and `mv` keeps the inode. The reader is that same user. A missing `~/.config` (and `~/.config/creds`) is created by
   `mkdir -p` with the user's umask. A root-owned `~/.config` fails `mkdir` or `mktemp`: the failure is **named** —
   distribution, directory, the program's stderr — and that distribution is not recorded.
4. **Atomic, and a working pointer is never truncated.** The text goes to `windows-binary.XXXXXX` in the same
   directory and is renamed over the pointer only when `tee` exited 0; any failure after `mktemp` runs
   `rm -f -- <temp>`. A run killed between `mktemp` and `mv` can leave one temporary file of a path's length; nothing
   reads it (E1 §4: the reader opens one fixed name), and it is named in §7's budget.
5. **Every step is bounded and killed as a tree** (security rule, *External processes*): the one-liner install 300 s
   (a download), every other step 15 s. A timeout is a value (`timeout`), never "the file is fine".
6. **The probes start `creds` the way the real `coai-mcp` does (O7, coai's warning).** No override variable, no
   `env`, no path to the Windows binary in any probe argv; `--cd ~`; a login shell (`bash -lc`) for the found-on-PATH
   row and the round trip; and the child is spawned with the extension host's environment **minus `WSLENV`**, so
   nothing of the Windows side crosses — a `coai-mcp` started by a client inside the distribution inherits nothing from
   the editor either. A test pins every probe argv and the spawn environment.
7. **F5 (O4): the relay asks `wslpath` per distribution** through `translateWindowsPath`, and `toWslPath` is
   deleted. The relay's start takes a map distribution → translated path; an empty translation passes no
   variable, and the relay falls through to the pointer and then the interop PATH (E1's ladder).
8. **Remote-WSL and Windows-side windows behave the same.** The extension is `extensionKind: ["ui"]`: in a Remote-WSL
   window its host is still Windows, so the flow, the paths and the commands are the same. The only difference: in a
   Remote-WSL window the window's own distribution is pre-ticked in the pick (`wsl+<name>` from the workspace
   folder's authority). The flow is offered only on `win32`.
9. **No re-write after an extension update is needed**, because the path holds no version (§2). A `creds` *Update*
   copies over the same file. The move between storage and the stable location is E3's, which rewrites the recorded
   distributions' pointers (parent §10.2.2). A second editor build (Insiders, another profile) that sets up the same
   distribution overwrites the pointer with its own storage path: the last setup wins, and Remove (E2.6) leaves a
   pointer that no longer names its own binary.

## 4. Stories

### E2.1 — the launcher carries stdin and keeps stderr (the one road)

- `runWslOutcome(args, ms, spawn?, input?)` gains an optional `input` (written to stdin, then closed) and the outcome
  gains `stderr`, capped like stdout (`OUTPUT_CAP_BYTES`). Same spawn, deadline and tree kill; existing callers keep
  their answers. The default spawner pipes stdin only when there is input, and the WSL steps pass an environment
  without `WSLENV` (decision 6).
- Tests (`wslProcess.test.ts`, the fake spawner already there): stdin reaches the child and is closed; stderr is
  kept and capped; a timeout still kills the tree.

### E2.2 — the pointer write (cornerstone)

New pure module `wslCliInstall.ts` (no `vscode`):
- `CONFIG_ENV_ARGV(distro)`, `configHomeFrom(stdout)` (the values after the last marker, or none) and
  `pointerPathIn(xdg, home)` — E1's rule (decision 2).
- `pointerSteps(distro, pointerPath)`: the argv of `mkdir -p -- <dir>`, `mktemp -- <dir>/windows-binary.XXXXXX`,
  `tee -- <temp>` (stdin: the translated path and `\n`), `mv -f -- <temp> <pointer>`, `rm -f -- <temp>`. A path
  that is not absolute, or holds a NUL, a line break or a `..` segment, is **refused, never quoted**: `[]`, and the
  caller names it.
- The orchestration `writePointer(distro, pointerPath, windowsBinaryInWsl, run)` in `wslCliSteps.ts` (no `vscode`,
  the runner injected) runs the steps in order and answers `written` or `failed: <step>, <stderr's last line>`.
- **Red first:** a test that runs the four steps' programs for real — the argv after `-e`, executed on Linux in an
  owned folder with a cleared environment and a bound (the scenario of §6, T3) — and watches a stub that writes
  straight to the pointer fail the "a failing `tee` leaves the old pointer byte for byte" row.

### E2.3 — the flow: install, check the Linux half, translate, write (cornerstone)

`wslCliSteps.setUpCliInDistro(distro, windowsBinary, run)` answers rows and a record, never throws:
1. Install the Linux half: `installArgv(distro, 'creds')` — `installArgv` widened with a target, default
   `creds-mcp` so the MCP flow is unchanged — then `installedPathFrom`. Empty: the row names the failure with
   `installFailure`'s wording widened to the product.
2. **Does it read the pointer?** `-e env CREDS_RELAYED_FROM_WSL=1 <linux> --help`; the marker `creds/windows-binary`
   (one constant, `POINTER_HELP_MARKER`, pinned to E1's `WindowsPointer.Marker` by a test that reads that C# line). Absent:
   a warning row naming the distribution and the binary — *this release does not read the pointer yet; it will after
   the next `creds` release, run this again then* — and the pointer is still written (it harms nothing, and the next
   install reads it).
3. Translate: `wslPathArgv(distro, windowsBinary)` and the absolute-line parse of `translateWindowsPath` (exported, not
   rewritten). Empty: a row, and nothing is written.
4. Config home (decision 2), then `writePointer`.
5. The probes (E2.4).
Then the record (E2.5) for a distribution whose pointer was written.

### E2.4 — the probes, as the real `coai-mcp` starts `creds` (O7, M6)

Three `ReadinessCheck` rows, each OK or with its exact fix:

| Row | argv (after `-d <d> --cd ~`) | OK when | Fix when not |
|---|---|---|---|
| a login shell finds `creds` | `-e bash -lc 'command -v creds'` | the last line is the installed path | not found: *open a new login shell; `~/.local/bin` is added at login (Ubuntu adds it only if it existed at login)*; another path: *`<path>` comes first on PATH — remove it or put `~/.local/bin` before it* |
| a program started without a login shell finds it | `-e sh -c 'command -v creds'` | the same | *programs started with `wsl.exe -e` (and MCP clients started that way) do not read your profile: name `<installed path>` in full there* |
| the window answers through `creds` | `-e bash -lc 'creds ls >/dev/null'` | exit 0 | 99: *`creds.exe` could not be started — the pointer `<path>` names `<translated>`*, plus the `[creds-for-devs]` line of stderr; 90: *no CredsForDevs window answered — keep one open*; timeout: *did not answer in 15 s*; other: the exit code and the stderr line |

**A green round trip must say what it went through (plan gate, finding 2).** Removing `WSLENV` does not remove a
`CREDS_WINDOWS_BINARY` a profile sets, or a `creds.exe` on the PATH (the owner's root symlink, §2). So a fourth row,
asked in the same login shell with a constant script, reads whether `CREDS_WINDOWS_BINARY` is non-empty and whether
`command -v creds.exe` finds anything: when either does, the row is not OK and says *the round trip may have gone
through `<that>`, not the pointer: E1's ladder reads the override first and the interop PATH last*. Only with that row
OK does a green round trip show that the pointer carried it — the case #196's closing check needs (§8).

`creds ls` raises no consent modal (M6, §2) and its stdout — the names enabled for the CLI — is discarded inside the
distribution; only the exit code and stderr come back. No probe argv holds `env`, `CREDS_WINDOWS_BINARY`, a `/mnt/`
path or the Windows path, and the spawn environment holds no `WSLENV` (decision 6); a test pins both over the
source of truth (the exported argv builders).

### E2.5 — the record: `credsInstall.wslDistros` (cornerstone)

`globalState` key `credsInstall.wslDistros`: per distribution `{ linuxBinary, pointer, windowsBinary }` — the
installed Linux path, the pointer's path, and the translated path written into it. Written only after the pointer was
written. Read by Remove (E2.6) and by E3's rewrite-on-move. A pure `withDistro` / `withoutDistros` returns new
objects (immutable data).

### E2.6 — entry points, Remove, and the texts

- **After Install `creds`** (the CLI branch of `runInstall`, `installFlow.ts:40-43`): on `win32` with distributions
  (`parseDistros`), a multi-pick *"Also make creds work inside WSL?"* with the place-holder *Pick distributions, or
  press Escape for not now*. Escape or none picked is *not now*: the path is still copied, as today.
- **The Install menu** for an installed CLI on `win32` gains **Set Up in WSL…** (pure `wslChoicesFor`, so
  `choicesFor` stays platform-free). It runs the same pick and flow against `binaryPath`.
- **In a Remote-WSL window** the window's distribution is pre-ticked (decision 8).
- **Per distribution, one message:** all rows OK → information *creds works in `<d>`: `<linux>` found by a login
  shell, the pointer `<pointer>` names `<translated>`, and the window answered.* Otherwise a warning listing every
  row that failed, each with its fix (the `whatIsMissing` shape, with a CLI heading).
- **Remove `creds`** (`applyInstallChoice`, `installFlow.ts:64`): with recorded distributions, a modal *Also remove
  creds from WSL? In `<d>`: `<linux>` and the pointer `<pointer>`.* — **Remove from WSL** / **Keep**. Per
  distribution: `cat -- <pointer>` (bounded); the pointer **and the Linux half** are deleted (`rm -f -- <pointer>`,
  `rm -f -- <linux>`) **only when the pointer's first line is the path this extension wrote** — otherwise another
  installation set the distribution up since and may use that Linux half, so both are kept and the message says so
  (plan gate, finding 0). A distribution's record is cleared only when its cleanup finished (deleted, or kept because
  another installation owns it); a failed or timed-out step keeps the record and names the step, and **Keep** keeps
  every record, so E3's rewrite and a later Remove still find them (finding 1). An uninstall of the extension does
  none of this (no `vscode:uninstall` hook until E5); the help says what stays inside a distribution.
- **The relay's fix text** (`commands/wslRelayCommands.ts:119`): *run Install… → Install `creds` (or Set Up in WSL…)
  and pick this distribution*.

### E2.7 — F5 (O4): the relay asks `wslpath`

- RED: a scan test over `src_vs_code/src/**/*.ts` (tests excluded) for a template literal that composes `/mnt/` — it
  finds `toWslPath` today; its companion finds a planted instance in a fixture string.
- `windowsBinariesFor(distros, windowsPath, translate)` (pure, injected translate) → a map; `WslRelayManager.start`
  takes the map and each launch reads its own distribution's entry. `extension.ts` starts the relay through one
  `startRelay` that bumps a generation, so a start superseded while it translated is dropped instead of restarting
  what a later call stopped. `toWslPath` and its test go.

### E2.8 — help, README, documents

- A new help topic **`cli-in-wsl`** in five languages (`.agents/PROJECT.md` rule 7, English the source), after
  `cli` in `helpOrder.ts`: the two halves, *Set Up in WSL…*, the pointer and what the probes mean, the manual line
  (E1's setup command, by reference to `creds --help`), and what Remove and an uninstall leave. `wsl-relay` names the
  new road in one sentence. `helpCatalog.test.ts`'s count moves to 39.
- `README.md` (the WSL paragraph of the CLI section), `src_vs_code/CHANGELOG.md` `[Unreleased]`,
  `research/module_extension.md` (a section beside *The install button now asks where the agent runs*, with a Mermaid
  diagram), `research/module_tests.md` (the new tests; the Windows-side harness row, §6), the parent's status and
  `## Changes`, `todo/README.md`.

## 5. Files

New: `src_vs_code/src/wslCliInstall.ts`, `src_vs_code/src/wslCliSteps.ts`, `src_vs_code/src/wslCliSetup.ts` (the
`vscode` half: picks, progress, messages, Remove), `src_vs_code/src/test/wslCliInstall.test.ts`,
`src_vs_code/src/test/wslCliSteps.test.ts`, `src_vs_code/src/test/noComposedMnt.test.ts`.
Changed: `wslProcess.ts`, `wslMcpInstall.ts` (`installArgv` target), `installFlow.ts`, `credsInstall.ts` (no change if
`wslChoicesFor` lives in `wslCliInstall.ts`), `extension.ts`, `wslRelay.ts`, `wslRelayManager.ts`,
`commands/wslRelayCommands.ts`, `helpEn.ts`, `helpDe.ts`, `helpEs.ts`, `helpRu.ts`, `helpUk.ts`, `helpOrder.ts`,
`test/wslProcess.test.ts`, `test/wslRelay.test.ts`, `test/helpCatalog.test.ts`, `README.md`, `src_vs_code/CHANGELOG.md`,
`research/module_extension.md`, `research/module_tests.md`, the parent plan, `todo/README.md`. No `package.json`
change: *Set Up in WSL…* is a choice of the existing Install message, not a command.

**Built beside the list (2026-12-07).** `relayStarter.ts` and its test: `extension.ts` sits at its size ratchet, so the
generation-checked start/stop moved out of it; `binaryInstaller.ts` (`installMenu` adds the WSL choices, for the same
reason); `remoteWindow.ts` (its `distroOfAuthority` exported rather than copied); `test/promptSiteLedger.ts` and
`test/promptSites.test.ts` (two new person-only prompts); `scripts/wsl-agent-relay-itest.cjs` (`start` takes the map).

## 6. Tests

Each row watched failing first (a new function starts as a stub that compiles).

| # | Guarantee | Where |
|---|---|---|
| T1 | The launcher writes `input` to stdin and closes it; stderr is kept and capped; a timeout kills the tree | `wslProcess.test.ts` |
| T2 | `pointerPathIn`: E1's T5 table — absolute `XDG_CONFIG_HOME`; empty, unset or relative falls back to `HOME`; no absolute `HOME` gives none. `configHomeFrom` reads after the LAST marker; a greeting before it is ignored | `wslCliInstall.test.ts` |
| T3 | **The write, run for real** (Linux, an owned folder, a cleared environment, a 10 s bound): a missing `.config` is created; the pointer holds the path and `\n`, mode 0600; a second write replaces it; a failing `tee` — a stub `tee` that exits 1, first on the test's own PATH, because a read-only directory does not stop `tee` writing a file `mktemp` already made (plan gate, finding 4) — leaves the old pointer byte for byte and no temporary file; a path holding a newline, a NUL, `..` or a relative path is refused before anything runs | `wslCliSteps.test.ts` |
| T4 | The flow's order and its stops: a failed install, a failed translation and a failed write each stop with a named row and record nothing; a Linux half without the marker gives the warning row and the pointer is still written | same, fake runner |
| T5 | **O7:** no probe argv holds `env`, `CREDS_WINDOWS_BINARY`, `/mnt/` or the Windows path; every probe argv has `--cd ~`; the login rows use `bash -lc`; the WSL steps' spawn environment has no `WSLENV` | same |
| T6 | The probe rows: each exit (0, 90, 99, other, timeout) gives its fix text; a login shell finding another path is not OK and names it | same |
| T6a | The fourth row: a non-empty `CREDS_WINDOWS_BINARY` or a `creds.exe` on the login PATH makes it not OK and named; neither makes it OK | same |
| T7 | Remove deletes the pointer and the Linux half only when the pointer's first line is the recorded path; a changed pointer keeps both and says so; a failed step keeps that record; Keep keeps all | same |
| T8 | **F5:** no source file composes `/mnt/` in a template literal; the scan finds a planted one — red today on `toWslPath` | `noComposedMnt.test.ts` |
| T9 | The relay passes each distribution its own translated path; an empty one passes no variable; a superseded start is dropped | `wslRelay.test.ts` |
| T10 | `POINTER_HELP_MARKER` equals the value of `WindowsPointer.Marker` in the C# source | `wslCliInstall.test.ts` |
| T11 | `wslChoicesFor` offers *Set Up in WSL…* only for an installed CLI on `win32`; the Remote-WSL authority parse | same |
| T12 | `cli-in-wsl` exists in all five languages; the count is 39 | `helpCatalog.test.ts` (existing loops) |

**The scenario harness** (`scripts/creds-cli-wsl-itest.cjs`, a sibling of `creds-mcp-wsl-itest.cjs`) needs Windows
`node` driving `wsl.exe` against a scratch distribution user. **Not built in E2** (Q3): T3 runs the write's programs
for real on Linux, and §8's hand check on the owner's machine is the end-to-end run. `module_tests.md` records the
flow as *not covered by a harness*, with that reason.

## 7. Growth budget

| Surface | Size | Retired by |
|---|---|---|
| The pointer, per chosen distribution | < 300 bytes | Remove (E2.6), when it still names this extension's binary |
| A stranded `windows-binary.XXXXXX` | one per killed write, < 300 bytes | nothing reads it; the help names it; E3's rewrite does not create more |
| The Linux `creds`, per chosen distribution | one AOT file (~8.6 MB) | Remove (E2.6) |
| `credsInstall.wslDistros` | one entry (< 300 bytes) per distribution | Remove clears it |
| `wsl.exe` children | at most one at a time per distribution, each bounded (300 s install, 15 s others) | the tree kill |

## 8. Done when, and the owner's questions

**Done when (#196 closes on this, O7):** in a distribution with **no pointer, no override and no root symlink**, with a
Linux half that reads the pointer, *Set Up in WSL…* alone turns the login-shell row, the no-other-route row and the
round trip green, and a
fresh MCP start there (`coai providers`) reads the vault. The owner's hand check, on their machine.

| # | Question | The owner's answer, 2026-12-07 |
|---|---|---|
| Q1 | The non-login row cannot be green in a clean distribution (§2: `wsl.exe -e` gets no `~/.local/bin`; no profile is edited). Close #196 on the login row + the round trip, with the non-login row reported as a fix to read? | **Yes.** #196 closes on the login-shell row and the round trip; the non-login row is reported only and gates nothing |
| Q2 | The released Linux `creds` (0.6.1) does not read the pointer; E1 is merged and **not released**. Release cli-v (E1) before the extension release that carries E2? | **Yes.** cli 0.7.0 (release PR #457) ships before the extension release with E2. Until then the flow writes the pointer and warns when the installed Linux half does not read it |
| Q3 | The Windows-side scenario harness `creds-cli-wsl-itest.cjs` | **Yes, a follow-up issue** (the coordinator files it). E2 ships with T3 and the hand check |

**Plan gate (session `7f661758`, 2026-12-06): `proceed`, 1 of 2 reviewers** (the other was rate-limited). Five
findings: four accepted (the Linux half kept with a foreign pointer, records kept until cleanup succeeds, the
no-other-route row, a deterministic `tee` failure); the harness finding rejected with Q3's reason.

**Code gate (same session, 2026-12-07): `proceed`, 4 of 8 reviewers** (one provider rate-limited). Eleven findings.
Accepted, seven: a failed temporary-file removal is said (2); the test fixture's new double cast goes (3); no in-place
push (4); an unreadable pointer keeps both files — absence is `test -e` and `test -L` both answering 1 (6);
*Remove from WSL…* stays in the Install menu while a record does, so Keep, a dismissal or a failed step can be retried
after the Windows half is gone (7, 9); the relay's translations run side by side (10). Rejected, four: the scenario
harness (0) and the live writer-reader check (1) — the owner deferred the Windows-side harness (Q3), the help marker
is read from `WindowsPointer.cs` and the hand check is the end-to-end evidence until it lands; one record per
distribution (5) — the Linux `creds` reads only the pointer at its current config home, so an earlier one is inert;
a cross-editor lock (8) — the gap is two bounded `wsl.exe` steps on a person's own click, and a lock file inside the
distribution would be a second contract the reader does not know.

**Whole-plan re-review (2026-12-07, after the PR #465 review's `~/.config` copy — the second change after approval):
`proceed`, 1 of 2 reviewers** (the other was rate-limited). The first session had reached Done, so each document
got its own fresh session, opened on a local alias branch at the same commit. This document (session `692d1bd3`),
three findings, all rejected: a cross-editor lock (a re-raise of code finding 8, same reason); keeping every pointer
location after the config home changes (an old pointer still names the extension's real `creds.exe`, and once that
moves the reader reports it missing instead of running anything; keeping them would need per-pointer contents);
a live writer-reader check (deferred by Q3). The parent plan (session `0b8f5e68`), five findings, all rejected: four
belong to epics not built here and are **carried to E3's stories**, which must answer them — recovery when the
update is killed between its two renames (§5.1); a recorded distribution that is unreachable while the binary moves,
across a restart (§5.5); an earlier `creds.exe` on PATH reading as shadowed, not on PATH (§5.3); two profiles
verifying and replacing the shared install at once (§5.1). The fifth — recording what a distribution held before
setup — is out of proportion: the Linux half is the published one-liner's own file, and Remove names the exact
paths in a modal and keeps both files when a pointer names another binary.

## 9. Not in E2

- No profile edit, no `sudo`, no root-owned file, no change to the person's MCP client config.
- No change to the MCP flow's behaviour (its `installArgv` default stays `creds-mcp`).
- No activation-time check of the CLI pointers (E3 rewrites them on its move).
- No `vscode:uninstall` cleanup inside a distribution (E5 never touches WSL; parent §5.6).

## 10. Definition of Done

- [ ] T1–T12 each watched failing first; the summary reports failure messages and passes.
- [ ] `npm run typecheck`, lint, the touched tests, the full extension suite once under the memory cap.
- [ ] The help in five languages, the README, the CHANGELOG, `module_extension.md`, `module_tests.md`.
- [ ] `plan-lifecycle.mjs` and the hygiene checks pass.
- [ ] `review_plan` on this document before the first story; `review_code` on the committed diff; every finding resolved.
