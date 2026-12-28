# PLAN — `creds_open_terminal` attaches a named tmux session, and ssh is that terminal's own process

> Status: **in progress, 2026-12-05: S0 measured (§3), S1 to S7, the POSIX harness `itest:session-terminal` and the owner-confirmed `start` request of §16 implemented on this branch (extension window, broker action, creds-mcp, the window that asked, the documents); S8 and O1 next.** Scope: the extension's SSH terminal for an agent's call
> (`src_vs_code/src`: `terminalManager.ts`, `sshConnect.ts`, `sshCommand.ts`, `sshTerminalOwners.ts`, `terminalTitles.ts`,
> `sshUseActions.ts`, `brokerProtocol.ts`), `creds-mcp` (`src_mcp/src`: `UseTools.cs`, `Program.cs`, `Windows.cs`),
> `src_broker_client/src/Endpoints.cs`, the generated `contract/mcp-tools-v1.json`, the help in five languages and the
> `research/` module documents. No server change, no change to the HTTP routes, no change to a Remote Bridge, no change
> to the release workflow. Decided by the owner on 2026-12-05. Every `file:line` below is on `main` at `e82bd86a`.

## 1. Symptom and goal

**Who needs this.** The coai v2 extension (`dew_flow_connect_other_ais`, epoch 4, epic E2 "sessions") keeps saved remote
tmux sessions and opens them through the MCP tool `creds_open_terminal`. A spike on Windows on 2026-12-05 found four
defects for that use. Each one is confirmed in the code (§2).

1. **A dropped connection leaves a live tab.** The SSH line is typed into a local shell. When ssh ends, the tab stays at
   the PowerShell prompt. No close event fires, and nobody gets the ssh exit code.
2. **"Reopen" reopens nothing.** While a tab of the same entry is open, the next call shows that tab and returns. After a
   drop, that tab is the dead shell.
3. **The terminal opens in another window.** From a Remote-WSL window the terminal appeared in a different VS Code
   window. A window in Restricted Mode (CredsForDevs is off there) also got its terminal in the main window.
4. **No session can be named.** The tool takes an entry id and nothing else. A `terminal` entry has no host, so a tmux
   session on a VM cannot be saved as an entry.

**Goal.** A call with a `session` name opens a terminal whose process is ssh, attached to that tmux session. The tab
closes when ssh ends, and its exit status is the ssh exit code. A dead tab is never reused. The answer says which tab
and which window. Where it can, the terminal opens in the window that asked. A call without `session` behaves exactly
as it does today, on every road.

## 2. What the code does today

| # | Fact | Where |
|---|---|---|
| F1 | The terminal is a pinned local shell, and the ssh line is sent as text | `src_vs_code/src/terminalManager.ts:62-65` |
| F2 | Reuse asks only "a terminal of this account and entry with no exit status" | `terminalManager.ts:51-58`, `sshTerminalOwners.ts:18-28` |
| F3 | The agent's action takes no body field and answers `{ opened: true }` | `sshUseActions.ts:467-509` (`validate` at `:475`), `brokerProtocol.ts:179-181` |
| F4 | The tool's schema is `entry` only | `src_mcp/src/Program.cs:737-738`, `src_mcp/src/UseTools.cs:94-106` |
| F5 | The consent dialog shows the action's `summarize` text | `sshUseActions.ts:476-478` |
| F6 | The key file is `keys/<pid>/call-<uuid>.key`, written before any terminal exists | `sshSession.ts:467-481`, `keyInstaller.ts:193-195` |
| F7 | The key file is deleted when THAT terminal closes; at once when no terminal was made or a live one was reused; on a throw; and on activate and deactivate | `sshConnect.ts:124-158`, `keyInstaller.ts:280-321` |
| F8 | A remote command with `-t` already has a seam | `sshCommand.ts:71-76`, `:229-231`, `:252-255` |
| F9 | Other roads need a shell that stays: the password terminal, the linked Terminal entries, the WSL relay prefix, the #103 pin | `sshConnect.ts:169-189`, `remoteLaunch.ts:247-250`, `sshSession.ts:394-419`, `pinnedTerminal.ts:56-58` |
| F10 | Each window announces itself as `endpoints/window-<pid>.json`: pid, port, socket, start time. No workspace, no window id | `cliEndpoint.ts:24-53`, `:88-97` |
| F11 | `creds-mcp` sorts the announcements newest first, drops dead pids, and posts to each in turn; the first answer that is not `not_found` wins | `src_broker_client/src/Endpoints.cs:89-90`, `:110-111`; `src_mcp/src/Windows.cs:172-192` |
| F12 | The extension runs on the UI side, so in a WSL window its host is on Windows | `src_vs_code/package.json:49-51` |
| F13 | In WSL the Linux half pumps the session to `creds-mcp.exe` and passes only `--caller`, after a `--help` probe, because environment variables do not cross | `src_mcp/src/Program.cs:210-224`, `src_mcp/src/CallerForwarding.cs:10-22`, `:46-67` |
| F14 | The caller record is a label that "never reaches a decision", and its folder is a basename | `src_broker_client/src/CallerIdentity.cs:15-19`, `:185-190` |
| F15 | The health answer has no version | `brokerProtocol.ts:164-167` |
| F16 | A Remote Bridge refuses `terminal` by its route path | `bridgeAllowList.ts:45-47`, `:73` |
| F17 | A program for a spawn on Windows is made absolute, so the current folder is never searched | `sshProgram.ts:354-385` |

F10 to F13 explain symptom 3 in full: the window is the newest-started one that holds the entry. A Restricted Mode
window has no CredsForDevs host, so it has no announcement and can never be chosen.

## 3. What was measured

| # | What | Result | By, when |
|---|---|---|---|
| M1 | Symptoms 1 to 4 of §1 | as written there | the coai spike, Windows, 2026-12-05 (reported by the lead) |
| M2 | A terminal whose process is ssh: does the tab close at exit, is `exitStatus.code` the ssh code, what does the person see for 255 | **Passed.** Local Windows window, `shellPath` the absolute `C:\Windows\System32\OpenSSH\ssh.exe`: the tab closed by itself with `exitStatus.code` = the ssh code and reason `Process` — 255 for an unresolvable host (646 ms), 0 and 1 for a remote `exit 0` / `exit 1` on `ai1-dev2` with `-t` (about 2.6 s). For 255 the person saw VS Code's own notice "The terminal process ... failed to launch (exit code: 255)" and the tab closed; nothing else came. | the S0 tool (d2e24e7c), owner runs on Windows, VS Code 1.149.0, 2026-12-05 |
| M3 | `shellArgs` as an array on Windows: a key path with a space; the remote command as one argument | **Passed.** `shellArgs` as an array on Windows: eleven awkward words reached a node script in a folder with a space unchanged; `ssh -F <config in a folder with a space>` read the whole path (`ssh -G` exit 0). | the S0 tool (d2e24e7c), owner runs on Windows, VS Code 1.149.0, 2026-12-05 |
| M4 | A WSL window: `shellPath: 'ssh'` resolves in the distribution; `/mnt/c/Windows/System32/OpenSSH/ssh.exe` works as `shellPath` | **Passed for the mechanism; the target rows did not run.** Remote-WSL window (`remoteName` wsl; the extension host is `win32`, kind 1, as F12 says): bare `ssh` and `/mnt/c/Windows/System32/OpenSSH/ssh.exe` both work as `shellPath` — `-V` gives 0 and an unresolvable host gives 255, the tab closes by itself. The two target rows (`exit 0`, `exit 1` on `ai1-dev2`) gave 255 in about 0.5 s: they used the bare WSL `ssh`, and the WSL `~/.ssh/config` has no `ai1-dev2` alias. Not a product fact: the product passes host, user and key itself (§4), never an alias. The key file is on the Windows side, so in a WSL window the product uses the Windows `ssh.exe` route (S6). | the S0 tool (d2e24e7c), owner runs on Windows, VS Code 1.149.0, 2026-12-05 |
| M5 | A variable of the extension's environment collection reaches a WSL terminal and the `creds-mcp` child of an agent there; what marker a restored terminal shows | **Passed, one half not measured.** In both windows a new terminal sees `CREDS_WINDOW` equal to the window number (read through shell integration), and a terminal opened before the variable shows VS Code's "environment changed" mark. Not measured: whether the `creds-mcp` child of an agent in such a terminal sees it (needs the product and an agent; a process started from the terminal is the same kind of child) — S6 tests it. | the S0 tool (d2e24e7c), owner runs on Windows, VS Code 1.149.0, 2026-12-05 |

A row of M2 to M5 that fails changes §4 or §5 before the plan round. No row failed for the product: §4 and §5 stand as written. The drafts are `results-windows.md` and `results-wsl-ui.md` of the runs `2026-12-05T18-46-08-637Z` and `2026-12-05T18-54-55-109Z`.

## 4. Decisions

**D1. ssh is the terminal's process only for a call with `session`.** Every other SSH terminal stays a typed line (F9).
A person's Connect shows ssh's own error text in the tab; a tab that closes at exit would lose it. For a session call
the close is the signal the caller needs. The dead tab of a person's Connect (symptom 2 for a person) is not fixed here:
[PLAN_connect_reopens_a_dead_ssh_tab.md](PLAN_connect_reopens_a_dead_ssh_tab.md).

**D2. The key file needs no new rule.** With ssh as the process, "the terminal closes" equals "ssh ended". So the
listener of F7 deletes the key when ssh ends. ssh needs the key only at login, so the key lives long enough. It also
lives shorter than today, when it stays as long as the PowerShell tab stays.

**D3. The remote command is fixed text plus the checked name.** Nothing else from the caller reaches the command.
The texts are in §6.1.

**D4. A terminal's identity is (account, entry, session).** A plain Connect never finds a session terminal, and the
password road never closes one. A session call reuses only a terminal of the same three values with no exit status.
Because ssh is the process, "no exit status" now means "ssh is alive". The lookup and the creation are one step per
identity: a second call for the same three values waits for the first one and then finds its terminal, so two
overlapping calls never make two terminals (plan round 1).

**D5. An old window is detected by a missing echo.** A window older than this change ignores `session` and opens a plain
shell (F3). F15 gives no version to probe. So the new window echoes `session` in its answer, and `creds-mcp` turns a 200
with no echo into a failure sentence (§6.5).

**D6. The answer never names a folder.** The tab's title holds the folder name. Commit `57fa6288` (#401) made the
answers name no folder that the agent may not view. So the answer holds only the last part of the title (§6.3).

## 5. The window that asked

**What would identify it.**

| Option | Verdict |
|---|---|
| A. The extension puts `CREDS_WINDOW=<its pid>` into its window's terminals, through the collection it already holds (`extension.ts:128`, `envCollectionRef.ts:18-21`). The pid is the number in the announcement's file name, and that file is not secret (`cliEndpoint.ts:5-11`). `creds-mcp` moves that endpoint to the front of the walk of F11 for a call with `session` only; every other call keeps today's order (plan round 1). In WSL the Linux half forwards it as `--window <pid>` beside `--caller` (F13) | **chosen**, story S6 |
| B. `VSCODE_IPC_HOOK_CLI`, `VSCODE_GIT_IPC_HANDLE`, `VSCODE_PID` | no: the extension's host is on Windows (F12) and cannot learn a WSL terminal's value; `VSCODE_PID` is shared by all windows. From memory, not measured |
| C. The process ancestry of `creds-mcp` | no: works only for an agent that an extension starts in a local window |
| D. The caller's folder | no: a basename, and a label by rule (F14) |

**Limits of A, said plainly.** It works when the agent runs inside an integrated terminal of that window, and the
terminal was opened after the extension update. An agent started from an extension's panel or from a desktop app has no
variable and gets today's order. A wrong, dead or missing value changes nothing: the rest of the walk is the fallback. A call without `session`, and
every other tool, keeps today's order, so the promise of §1 holds.
The choice of window is not a permission: the entry's switches and the consent dialog decide as before, in the window
that answers.

**What ships in every case (S4).** The answer names the window that opened the terminal, and the tool's description
says that it can be another window and is never a window in Restricted Mode.

## 6. Design — the exact texts

### 6.1 The arguments and the remote command

- `session`, optional: `^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$`. No `.` and no `:` (tmux changes them in a session name, and
  `-t a.b` names a pane). No leading `-`.
- `sessionMode`, optional: `create-or-attach` (the default) or `attach-only`. A `sessionMode` without `session` is refused.
- create-or-attach: `tmux new-session -A -s <session>`
- attach-only: `tmux attach-session -t =<session>` (`=` makes tmux match the whole name, not a prefix)
- ssh gets `-t`, and the command is the last argument after `--` and the destination (F8).
- Refusals (`invalid_request`, before any dialog and before any key file):
  `session must be 1 to 64 characters: letters, digits, "_" and "-", and it must not start with "-".`
  `sessionMode must be "create-or-attach" or "attach-only".`
  `sessionMode needs session.`

### 6.2 The terminal

- `createTerminal({ name, shellPath: <ssh program>, shellArgs: <argv>, env?, color? })`, no `sendText`.
- The program is absolute on Windows (F17). In a WSL window it is `ssh`, or the Windows client's path on that route.
- The argv is the argv form of the typed line: the same options from the same functions (`sshOptionArgv`, `portArgv`,
  the host-key options), with no quoting added by the composer.
- Routes: a local window with a key, with the agent, with a password (the askpass environment at creation, as today);
  a WSL window on the relay route (`env: { SSH_AUTH_SOCK }`) and on the Windows-client route. A Remote-SSH window keeps
  today's refusal.
- Title: `Creds SSH: <folder> / <entry> [<session>]`, or `Creds SSH: <entry> [<session>]` with no folder, built in
  `terminalTitles.ts` like every other title.
- When a session terminal closes with a code that is not 0, the window shows one notice:
  `The SSH terminal for "<entry>" [<session>] ended with exit code <n>.`

### 6.3 The answer

```json
{ "opened": true, "session": "work", "sessionMode": "create-or-attach", "reused": false,
  "terminal": "vm-1 [work]", "window": { "pid": 12345, "remote": "wsl" } }
```

`terminal` is the last part of the title: `<entry> [<session>]`. `window.pid` is the number of the window's announcement
(F10; not secret), the same number as `CREDS_WINDOW` of S6, so the agent can tell its own window from another;
`window.remote` is the window's remote name, or empty. No workspace name and no folder name: in a single-folder
workspace the workspace name is a folder name (plan round 1). No field holds a path, a key file name, a host key or a
secret. A call without `session` answers exactly `{ "opened": true }`, as today.

### 6.4 The consent dialog

The gates do not change: the entry's *Usable by agents* switch, then the entry's own consent setting. The dialog shows
the `summarize` text (F5), which becomes one of:

- `open an interactive SSH terminal in VS Code and attach the tmux session "<session>" (created if it is not there)`
- `open an interactive SSH terminal in VS Code and attach the tmux session "<session>" (only if it exists)`

### 6.5 The tool's description (draft) and the old-window sentence

```text
Open an interactive terminal on an SSH host, in the person's editor, connected with
the stored credential. Give the entry's `id` from creds_list.

This is for THEM, not for you: you cannot read what happens in it or type into it. Use it
when the next step needs a human at a prompt — and the person approves the opening whenever
this entry's consent setting asks for one.

`session` (optional) names a tmux session on the host: 1 to 64 letters, digits, "_" or "-".
The terminal then runs `tmux new-session -A -s <session>`: it attaches the session, and
creates it when it is not there. With `sessionMode: "attach-only"` it only attaches, and the
terminal ends at once when the host has no such session. With `session`, ssh is the
terminal's own process: the tab closes when ssh ends, and a call after that opens a new one.
While a tab for the same entry and session is open, a call shows that tab and opens nothing.

The answer says `opened`, and with `session` also `reused`, `terminal` (the last part of the
tab's title) and `window` (the process id and remote kind of the VS Code window that opened it). That window
is one where CredsForDevs runs and holds the entry. It can be another window than yours, and
it is never a window in Restricted Mode. Tell the person which window it is.
```

Old window (D5): error `A terminal opened, but it is a plain shell and not the tmux session: that window's CredsForDevs
is older than the session argument.` Hint: `Ask the person to update the CredsForDevs extension and to close that
terminal, then call again.`

## 7. Build order

S0 → S1 → S2 → S3 → S4 → S5 → S6 → S7 → S8. S1 and S2 are pure and can be built together. S6 comes last and can be cut
(§12, Q6). O1 is independent. The stories are in `## Epics`.

## 8. Test plan

- **Extension:** `node:test` on the compiled `out/test`, with `vscode` replaced by `loadWithVscode`
  (`src_vs_code/src/test/terminalManager.test.ts:1-60`, `sshConnectWorld.ts`). New pure logic imports no `vscode`
  (`.agents/PROJECT.md`, rule 3).
- **`creds-mcp`:** xUnit v3 through the test executable, never `dotnet test`. Patterns: `UseToolsTests`,
  `CallerForwardingTests`, `WindowsTests` with `Support/StubBroker.cs`.
- **Contract:** `contract/mcp-tools-v1.json` is regenerated (`npm run contract:mcp`); `listFieldsHidden.test.ts` and
  `readmeClaims.test.ts` guard it.
- **Scenario:** new rows in `src_vs_code/scripts/creds-mcp-itest.cjs` (pass-through, a bad name, the missing echo) and
  in `creds-mcp-wsl-itest.cjs` (`--window`). A new POSIX harness `itest:session-terminal`: a real `sshd`, a real `tmux`,
  the argv of S2 run in a pty; the process ends when tmux detaches, and attach-only on a missing name ends with a code
  that is not 0. Built (2026-12-06) as `src_vs_code/scripts/session-terminal-itest.cjs`: it reuses `itestSshd.cjs` (`startSshd`, `launch`, `endChild`) and the key helpers of `itestBridgedRig.cjs`, runs the client in a pty with util-linux `script`, and runs in CI after the bridge note step. It also holds that a create-or-attach twice reaches one session and that a killed connection ends ssh with 255.
- **Red first:** every new behaviour has a test that was seen to fail, and the summary reports the failure and the pass.
- **Not automatic:** `createTerminal` itself. S0 and the owner's hand checks cover it: open, detach, the tab closes;
  kill the connection, the tab closes with 255 and the next call opens a new one; attach-only on a missing name; two
  session names on one entry; a plain Connect beside them; the same from a Remote-WSL window.
- Local runs follow `common/local-cpu-budget.md`.

## 9. Neighbour plans

| Item | Which plan builds it | The other plan's part |
|---|---|---|
| What the `--caller` argument carries across the WSL relay (the session, its name, the tab's title) | [PLAN_consent_names_codex_and_wsl_sessions.md](PLAN_consent_names_codex_and_wsl_sessions.md) | this plan does not change `--caller`, `CallerRecord` or `CallerSource` |
| A second argument of the relay, `--window <pid>`, with its own `--help` probe, and the order of the window walk | this plan (S6) | that plan does not read or change it |

Order: either plan can go first; they touch the same launch line (`Program.cs:210-224`) and no common field. Everything
else in the two plans is disjoint.

Plans this one does not change and takes no part of:

- `todo/PLAN_marketplace_entra_publish.md`: the extension's publish road. This plan uses the release workflow as `main`
  has it on the release day (§13). No file of that plan is edited.
- `todo/PLAN_remote_bridge_scoped.md`: `terminal` stays refused on a Remote Bridge (F16). A body field changes nothing
  there; S4 has a test that says so. No file of that plan is edited.
- [PLAN_ssh_line_runs_in_login_shell.md](PLAN_ssh_line_runs_in_login_shell.md) and
  [PLAN_profile_ends_the_shell.md](PLAN_profile_ends_the_shell.md): the tmux command is not put through the login shell
  here (§12, Q4).
- [../research/PLAN_terminal_command_over_ssh.md](../research/PLAN_terminal_command_over_ssh.md): its composer and its
  road scan stay as they are; S2 adds the argv form beside `buildSshCommand` and extends the scan in the same commit.
- [../research/PLAN_mcp_wsl_bridge.md](../research/PLAN_mcp_wsl_bridge.md): the relay's design, read for S6.

**Across repositories.** The consumer is `dew_flow_connect_other_ais` · its plan for epoch 4, epic E2 "sessions"
(`v2/epoch-4/e2-sessions-creds/SPEC.md` there). That plan relies on §6.1, §6.3 and on the limits of §5.

## 10. Growth surfaces

None that is new. A key file is written per call, as today, and F7 deletes it (now when ssh ends). A terminal closes
with its ssh, or the person closes it. `CREDS_WINDOW` is one variable per window. No table, no cache, no log line that
did not exist.

## 11. Risks

1. A tab that closes at exit hides ssh's error text from the person. The notice of §6.2 and the exit code are the
   answer; M2 decides if that is enough.
2. Windows joins `shellArgs` into one command line. A path with a space or the one-word remote command can break (M3).
3. A bare `ssh` as `shellPath` on Windows could run an `ssh.exe` from the workspace folder. S2 demands an absolute
   program or a refusal (F17).
4. A second composer can drift from `buildSshCommand`. S2's equality test is the guard.
5. `terminalTitleScan.test.ts` and the road scan can reject a new `createTerminal` site. The new code stays in
   `terminalManager.ts`, and the scans are extended in the same commit.
6. S6: an old value in an old terminal, a marker on restored terminals (M5), and no cover for an agent outside a terminal.
7. The two artefacts ship on their own clocks. D5 covers a new `creds-mcp` with an old window; an old `creds-mcp` offers
   no `session` at all.
8. The extension's publish can be red for its own reason (the stored Marketplace token). This plan does not repair it.
9. tmux is missing on the host, or is only on a `PATH` that the login profile sets: the terminal ends with 127.
10. Agent forwarding into a long tmux session leaves an old agent socket after a new attach. Not changed; the help says it.
11. Not read: `brokerConsentMemory.ts`. S4 confirms that "once every 12 hours" stays keyed by entry and action.

## 12. Questions for the owner

The owner confirmed every answer on 2026-12-05 ("Approve all drafts").

| # | Question | Answer |
|---|---|---|
| Q1 | ssh as the process for every SSH terminal? | No, only with `session` (D1). *Owner confirmed 2026-12-05.* |
| Q2 | The name's alphabet? | `^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$`, and `=` on attach (§6.1). *Owner confirmed 2026-12-05.* |
| Q3 | The default mode? | `create-or-attach`; `sessionMode: "attach-only"` for the other. *Owner confirmed 2026-12-05.* |
| Q4 | Run tmux through the login shell (`loginShellCommand`, `remoteLaunch.ts:236-238`)? | Not now; look again when the two login-shell plans ship. *Owner confirmed 2026-12-05.* |
| Q5 | Return the terminal's name? | The last part of the title only, with `reused` and `window` (§6.3, D6). *Owner confirmed 2026-12-05.* |
| Q6 | The window that asked, in this change? | Yes, as the last story (S6). Cut it to its own plan if M5 fails. *Owner confirmed 2026-12-05.* |
| Q7 | A live session terminal exists in another window? | A second one opens; tmux accepts two clients, and a window cannot see another window's terminals. *Owner confirmed 2026-12-05.* |
| Q8 | Fix the dead tab of a person's Connect here? | No; the stub [PLAN_connect_reopens_a_dead_ssh_tab.md](PLAN_connect_reopens_a_dead_ssh_tab.md). *Owner confirmed 2026-12-05.* |
| Q9 | The road for large bytes to a host? | Later, in [PLAN_agent_sends_a_file_to_a_host.md](PLAN_agent_sends_a_file_to_a_host.md). The small story O1 can go now. *Owner confirmed 2026-12-05.* |
| Q10 | `creds terminal --session` in the CLI (`agentCliArgs.ts:17`)? | Later; the window checks the body on every door, so nothing blocks it. *Owner confirmed 2026-12-05.* |
| Q11 | A session call on a password entry? | Allowed; the same askpass environment as today, and it ends with ssh. *Owner confirmed 2026-12-05.* |

## 13. Release

- release-please decides the versions from the commits (`release-please-config.json:4-5`, `:104-128`). A `feat` that
  touches `src_vs_code` gives extension 1.26.0; one that touches `src_mcp` gives mcp 0.13.0 (today 1.25.0 and 0.12.0).
  No version is typed by hand; `lockfileVersion.test.ts` guards the lock file.
- **Three steps wait for the owner:** the merge of the feature pull request; the merge of the release pull request of
  the extension (it cuts `extension-v1.26.0`, and the release workflow publishes to the Marketplace); the merge of the
  release pull request of `creds-mcp` (it cuts `mcp-v0.13.0`; the Windows zips are unsigned while
  `ALLOW_UNSIGNED_RELEASES` is set). Nothing is published without the owner's go.
- Order: the extension first, so the first session call meets a window that knows `session`.
- After the release: install `creds-mcp` again on Windows and in WSL (`binaryInstaller.ts:117`, `credsInstall.ts:70`);
  check that each tag holds the commit (`git merge-base --is-ancestor`); then promote this plan with its deviations.

## 14. Definition of Done

- [x] §3 has a result for M2 to M5, with the OS, the VS Code version and the date.
- [x] A call with `session` opens a terminal whose process is ssh; a call without it gives today's terminal and today's
      answer, byte for byte (tests).
- [x] A bad `session` or `sessionMode` is refused with the sentences of §6.1, before any dialog and before any key file.
- [x] A terminal with an exit status is never reused; a plain Connect and a session call never find each other's terminal;
      two overlapping calls for the same (account, entry, session) make one terminal (test).
- [x] The key file is gone after the close event, after a throw, and at once on reuse.
- [x] The consent dialog shows the session name in both modes; no gate changed.
- [x] The answer has the shape of §6.3 and names no folder, no workspace, no path and no secret (a single-folder workspace
      test); a bridged call is refused as before.
- [x] `creds-mcp` answers the old-window sentence for a 200 with no echo; `contract/mcp-tools-v1.json` is regenerated.
- [x] S6 is built with its tests, or cut with the reason written here.
- [ ] `dotnet build` has 0 warnings; the test executables and `npm test` are green; the new itest rows pass.
- [x] The help in five languages, `research/module_extension.md`, `module_mcp.md`, `module_tests.md` and the changelog
      say what is true.
- [ ] The coai gate: a plan round reached `proceed` before code, a code round ran on the finished branch, every finding
      was resolved, and the summary says how many reviewers answered. A security review ran.
- [ ] `plan-lifecycle.mjs` and `pin-check.mjs` pass. The owner's hand checks of §8 are recorded.

## 15. Decision and deviation log

Decisions above stand. What the rounds after the build changed or added is written here, with its date.

- 2026-12-06 code gate: a session name cannot begin with '-' (narrower than §12's alphabet; a leading '-' can be read as an option). Owner to note.
- 2026-12-06 code gate: a live check holds the two copies of the name rule together: `sessionRuleParityLeg` of `creds-mcp-itest.cjs` sends one generated set of names and modes to the real `creds-mcp` and to the window's validator and fails when a decision or a sentence differs.
- 2026-12-06 code gate: the tool description, the answer docs and the help (five languages) say that `opened` means the terminal process was started, not that ssh connected or that tmux attached; a later failure is shown in VS Code, where the tab closes with ssh's exit code.
- 2026-12-06 code gate: `session-terminal-measure/start.cjs` stops at once, with the message and a non-zero exit, when the editor cannot be started.
- 2026-12-06 security review F1 (high): a double quote in a word is refused for a Windows ssh client (win32, an `.exe`, or a program under `/mnt/`), in `buildSshArgv` and `buildSshCommand`; a key path can be free text (sync, share, import, an agent's create) and a command line splits it. The M3 samples of the measuring tool gain the word.
- 2026-12-06 security review F2 (high): the session terminal and every other `createTerminal` that carries an environment (including `openPasswordTerminal`, which shipped in a release) are `isTransient`, so VS Code does not save a password or re-run ssh at the next start.
- 2026-12-06 security review F3 (low): `attach-session -t '=<name>'` stands in single quotes (zsh expands a word that starts with `=`). §6.1's text `-t =<session>` is read with the quotes.
- 2026-12-06 security review F4 (low): the session terminal has a folder of its own (home; `/` for WSL of a Windows host), so a bare `ssh` is not looked up in the workspace folder.
- 2026-12-06 security review F5 (low): a live tab is reused only for the target it was opened with.
- 2026-12-06 security review F6 (hardening): `sessionRemoteCommand` checks the name and the mode again and throws.
- 2026-12-06 security review: the notice the person sees when the terminal opened names the session.
- 2026-12-06 §8 harness: `itest:session-terminal` is built and wired into CI (`session-terminal-itest.cjs`; the CI job installs `tmux`). It runs the argv of S2 in a pty against a real `sshd -d` and a real `tmux` and holds four endings: a detach ends ssh with 0; attach-only on a missing name ends with a code that is not 0 (tmux's 1); create-or-attach twice reaches one session; a killed connection ends ssh with 255. Seen red once with a wrong remote command. The tmux server of the run is private (`SetEnv TMUX_TMPDIR` of the rig's `sshd`).
- 2026-12-06 CI of #445: `windowsParsers.test.ts` ("the words buildSshCommand emits for win32 reach the program as the raw values") now holds F1: a key path, jump or pin file with a double quote gets no line and the `whyNoLine` sentence; every other hostile value (a bare injected command, so the single and curly quotes and the `$(...)` subexpression have no double quote) still reaches the program as the raw value and creates no file. The case runs on Windows CI only; its logic was checked by hand on Windows PowerShell 5.1 through WSL interop.


- 2026-12-06 owner decision (§16): `start` is added to `creds_open_terminal`: a NEW session starts Claude Code, an existing one is only attached. Built in `sshSessionStart.ts` (TypeScript) and `SessionRule.cs` (C#), with the contract, the tool description, the consent text, the echo, the help in five languages and the changelog. The folder alphabet leaves out `'` and `$` (decision in §16).
- 2026-12-06 self security review of the `start` road (method: read every place a `start` word travels, then try hostile values on each; the checks below are tests). Findings, none open:
  - S-1 injection by a field: each word is checked against an alphabet in four places (the window's `validate`, `parseSessionRequest`, `sessionRemoteCommand`, which throws, and the C# rule in `creds-mcp`), and nothing is escaped. Tests: the owner's payloads (`-x`, `a#{pane_id}`, `/tmp/a'b`, `/tmp/$(id)`, a newline, a relative path), every ASCII control character at the start and the middle of a folder, a trailing newline, full-width and Arabic-Indic digits, `__proto__` and unknown fields. The live parity leg of `creds-mcp-itest.cjs` sends the same generated cases to the real `creds-mcp` and to the window's validator and fails on any difference in decision or sentence.
  - S-2 option injection: `--` ends tmux's options before `claude`, the id is hexadecimal and follows `--resume`, the folder starts with `/` and follows `-c`, the program is one fixed word. No caller word can be read as an option.
  - S-3 the login shell: ssh sends one argument and the host's shell splits it. The alphabet has no character that any shell family (sh, bash, zsh, fish, csh) reads as syntax, except the space, which is held by single quotes that csh and fish read the same way. The shell family was not measured for fish and csh; the argument does not need it.
  - S-4 the Windows client (F1): the command holds no `"`. Tests in `sshArgv.test.ts`: no word of the argv holds `"` for win32, for an ssh.exe under `/mnt/c` and for linux; a hostile folder is refused before any argv is built.
  - S-5 a session already there: tmux ignores the command and `-c` (measured, 3.6); the real-sshd test T6 shows the fake `claude` is started once for two opens. A live tab is shown and nothing is started.
  - S-6 old windows: an older window ignores `start` and opens the session without Claude Code; `creds-mcp` compares the echo and tells the agent. An older creds refuses the unknown field. Tests in `SessionTerminalTests.cs`.
  - S-7 leaks: the echo is the checked request only (no key, path of the key, entry name, workspace). The folder is the agent's own value, and the consent text shows it to the person before anything starts.
  - S-8 accepted limit, for the owner: the consent memory is keyed by account, entry and rungs, not by `start`, so inside a "once every 12 hours" window the person is not asked again for a different folder or id. This is the same as for the session name (§12), and the agent can neither read nor type in the tab. A call that is asked every time (the default) shows the start each time.
  - S-10 found by the live parity leg: a `start` with two keys that differ only in case (`program` and `Program`) is refused by the SDK's own reader before the rule of `creds-mcp` runs, so its sentence is the SDK's and not the rule's. It is a refusal and nothing is posted, so it is kept out of the same-sentence comparison and has a check of its own (both sides refuse).
  - S-9 accepted limit: `claude` is found by the host's PATH for `$SHELL -c`, which can be shorter than a login PATH; when it is not found the tab closes with code 127. Said in the help and the changelog.
- 2026-12-06 owner decision (§16), tests: the work of `start` is in `sshSessionStart.ts` and `SessionRule.cs` and is held by `sshSessionCommand.test.ts`, `sshUseActionsStart.test.ts` (with `sshUseWorld.ts`, the world of the action tests, moved out of `sshUseActions.test.ts` to keep it under the 800-line limit), `terminalManagerSession.test.ts`, `sshArgv.test.ts`, `sessionTerminalHelp.test.ts`, `SessionTerminalTests.cs`, the `start` cases of the parity leg and the rows T5 to T7 of `itest:session-terminal`. T5 to T7 were seen red once, with the `start` taken out of the request: six checks failed.
- 2026-12-10 owner decision, "Fix the words": the owner chose the softer wording for `opened`. It means the editor created the terminal, not that ssh started, connected or that tmux attached; a launch failure shows in that terminal. This replaces the stricter sentence of the 2026-12-06 code gate line above (kept as it was), which said the terminal process was started.
- 2026-12-28 superseded by [PLAN_session_start_login_shell.md](../research/PLAN_session_start_login_shell.md): `claude` of `start` runs through the account's login shell (the S-9 limit and the "no login shell" decision of §9 and Q4 no longer hold for it), `start` also takes `name`, `sessionId` and `resumeIfSaved`, and the title of a session terminal no longer names the folder.

## 16. Owner-confirmed plan change, 2026-12-06: a strict `start` request

The owner decided (2026-12-06) that a session call may also say what a NEW session runs. It is a change to §4 to §6, made before
any code of it. Everything above stands; this section adds to it.

- **The field.** `start`, optional, an object, accepted only together with `session` and only when the mode is `create-or-attach`
  (the default). With `sessionMode: "attach-only"` it is refused: a reconnect never starts anything.
- **`start.program`**, required: the one word `claude`. An allow-list of one; any other value is refused and the sentence names the legal value.
- **`start.resume`**, optional: a canonical id, 8-4-4-4-12 hexadecimal digits. Upper case is changed to lower case on both sides, and the
  lower-case text is what is sent, run and echoed.
- **`start.folder`**, optional: an absolute POSIX path on the host: it starts with `/`, has 1 to 1024 characters, and every character is
  a letter, a digit, a space or one of `/ . _ - + @`. Everything else is refused, so a control character, NUL, `#` (tmux formats it in `-c`),
  `'`, `"`, `$`, a backtick, a backslash, `;`, a newline, a leading `-` and a relative path never reach a host. **Decision: `'` and `$` are NOT
  allowed.** They would be safe only if the word were quoted correctly for every login shell a host can have, and the one rule that cannot be wrong is
  an alphabet in which no quoting is ever needed (as for the name, D3). The folder still stands in single quotes in the remote command, for the
  one character left that a shell splits on, the space.
- **The remote command** of a call with `start`: `tmux new-session -A -s <name> [-c '<folder>'] -- claude [--resume <id>]`. ssh sends the remote command as
  ONE argument (`buildSshArgv` puts it after `--`, the destination); the host's sshd hands that text to the account's shell as `$SHELL -c '<text>'`, which
  splits it into words. So the text is what a shell reads, and it is fixed text plus a checked name, a checked id and a checked folder in single
  quotes. It holds no `"`, so the Windows command-line refusal of F1 never triggers on it.
- **Measured, tmux 3.6, this machine.** With `-A` on a session that exists, tmux attaches and does not run the command again (a fake `claude` that logs its
  start ran once for two opens), and `-c` does not change that session's start directory. `#{pane_id}` in `-c` is expanded by tmux (a format), `$HOME` is not.
  A folder that does not exist does not fail the call: tmux makes the session and its shell starts in another folder. **Not measured:** other tmux versions.
- **The answer** echoes the checked request: `start: { program, resume?, folder? }`. `creds-mcp` compares the echo with what it sent; a 200 without it
  is an older window, answered with a sentence that says Claude Code was not started (the older window has already opened the session: the same limit as D5).
- **A tab that is already open** for the same entry and session is shown, as before, and nothing is started or changed: `reused` says so.
- **When `claude` is not installed** on the host, tmux's command ends at once and the session closes with it; the tab closes. This is shown in VS Code, as every
  later failure is.
- **The consent text** says that a new session starts Claude Code, with the id and the folder when they were sent.
- **Not changed:** the gates, `--caller`, the window order, the title of the tab, the reuse key (account, entry, session, target).
- **Tests, red first:** the allow-list, the id, the folder payloads (`-x`, `a#{pane_id}`, `/tmp/a'b`, `/tmp/$(id)`, a newline, a relative path), `start` with
  `attach-only`, the Windows client (no `"` in any word), the live parity check of the two validators with generated `start` cases, and the
  `itest:session-terminal` rows: a new session runs a fake `claude` placed first on the host's PATH, a second open only attaches.

## Epics

One epic. Its stories are here, not in a document of their own, as for a plan of this size.

Cornerstones: 2 of 10 — S2, S3

### E1 · A session terminal for an agent's call

- **Goal.** §1.
- **Scope.** §4 to §6, §8, §13.
- **Depends on.** Nothing in this repository. The consumer waits for it (§9).
- **Done when.** §14 is ticked, except the owner's steps, which are owed to the owner.
- **Cornerstone areas.** The argv composer (S2): a wrong word runs a different command on a host, or a different
  program on this computer, and every other test stays green. The open half (S3): a mistake leaves a private key on
  disk, or hands one entry's session to another call.

**Stories.**

- **S0 · Measure first.** No product code. M2 to M5 on Windows with a local window and a Remote-WSL window.
  *Done when:* §3 is filled.
- **S1 · The name rule and the remote command.** New `src_vs_code/src/sshSessionCommand.ts` (no `vscode`) and its test.
  *Done when:* a table test passes for both modes; a space, a quote, `;`, `$`, a dot, a leading `-`, 65 characters, an
  empty text and a non-text are refused with the sentence of §6.1; an unknown mode and a mode without a session are refused.
- **S2 · The argv form of the ssh command** (cornerstone). `sshCommand.ts` (new `buildSshArgv`, from the parts of
  `buildSshCommand`, `:213-245`), `sshProgram.ts` (`spawnableSshProgram`), their tests, the road scan.
  *Done when:* for a table of entries (key, port, jump, pin, agent forwarding, accept-new) the argv equals the words of
  the typed line without their quotes; the composer adds no quote character; on `win32` the program is absolute or the
  answer is a refusal.
- **S3 · The window opens the session terminal** (cornerstone). `terminalManager.ts` (new `openSshSessionTerminal`;
  `openSshTerminal` unchanged), `sshTerminalOwners.ts`, `terminalTitles.ts`, `sshConnect.ts` (`ConnectOptions.session`;
  `openReady`, `:112-114`; the listener of `:133-138`), `sshSession.ts` (`ReadySsh` carries the relay's socket path
  beside `prefix`), and the tests `terminalManager`, `sshConnect`, `sshConnectRemote`, `terminalTitles`,
  `terminalTitleScan`. *Done when:* the DoD lines on reuse, on identity and on the key file hold; the close notice of
  §6.2 is shown for a code that is not 0; every existing test of these files passes unchanged.
- **S4 · The broker's action, the consent text, the answer.** `sshUseActions.ts:467-527`, `brokerProtocol.ts:179-181`,
  `scripts/emit-contract.mjs` if it emits the shape, the tests `sshUseActions` and `bridgeAllowList`. It reads
  `brokerConsentMemory.ts` and records what keys a remembered consent. *Done when:* the DoD lines on refusals, on the
  dialog and on the answer hold.
- **S5 · `creds-mcp`.** `Program.cs:664-739` (a `terminal` case with `string? session = null, string? sessionMode =
  null`; a parameter with no default is required, `:696-698`), `UseTools.cs:94-106` and `:477-485`, `McpJsonContext.cs`,
  `src_mcp/README.md`, `UseToolsTests.cs`, `ToolsTests.cs`, `contract/mcp-tools-v1.json`, `creds-mcp-itest.cjs`.
  *Done when:* the body's key set is a unit test; the tool checks the name with the same rule and posts nothing for a
  bad one; the old-window sentence is tested; the contract guards pass.
- **S6 · The window that asked** (last; can be cut). The extension sets `CREDS_WINDOW`; `Endpoints.cs` gets a pure
  `Preferred(endpoints, pid)`; `Windows.cs:142-165` uses it for a post; new `src_mcp/src/WindowForwarding.cs` after
  `CallerForwarding.cs`; `Program.cs:210-224` and the help text; `EndpointsTests`, `WindowsTests`, a twin of
  `CallerForwardingTests`, `creds-mcp-wsl-itest.cjs`. *Done when:* for a session call a live announced pid is asked first, and a call without `session` keeps today's order; an unknown, dead
  or malformed value gives today's order; an old `creds-mcp.exe` is started without the flag; `creds_list` still merges
  every window.
- **S7 · The documents.** The help article in `helpEn.ts` and the same article in `helpDe.ts`, `helpEs.ts`, `helpRu.ts`,
  `helpUk.ts`; `research/module_extension.md`, `module_mcp.md`, `module_tests.md`; the README where a claim test names
  the tool's text; the changelog. *Done when:* the claim tests and `plan-lifecycle.mjs` pass.
- **S8 · Review and release.** The code round, the security review, the owner's hand checks, then §13.
  *Done when:* §14 is ticked and the plan is promoted.
- **O1 · An over-limit call answers a sentence** (optional, its own `fix` commit). A request body over 64 KiB ends as
  "An error occurred invoking 'creds_exec'." (the cause is in
  [PLAN_agent_sends_a_file_to_a_host.md](PLAN_agent_sends_a_file_to_a_host.md), §2). The window sends its 413 before it
  closes the socket (`brokerRequests.ts:306-316`, `credsAgentServer.ts:488-493`), and `creds-mcp` turns a transport
  error of a post into a failure with a hint (`BrokerClient.cs:170`, `Windows.cs:172-188`).
  *Done when:* a 100 KB command gives `{"error","hint"}` and no protocol error, in a unit test on each side.
