# PLAN — a session terminal starts Claude Code through the login shell, can name it, can be ended, and the server updates while it runs

> Status: **IMPLEMENTED, 2026-12-28.** Branch `feat/session-start-login-shell`; not released. Deviations in §9. Scope: `src_vs_code` (session command, `start` checks, terminal
> title, terminal action, a new end-session action, binary installer, help ×5, changelog), `src_mcp` (`SessionRule.cs`, `UseTools.cs`, `Program.cs`), `contract/broker-v1.json`,
> the generated `contract/mcp-tools-v1.json`, `research/`. No server change, one new loopback broker action, no release.

## 1. Symptom and goal

The owner's real pass of saved coai sessions, 2026-12-28 (Windows VS Code, a Linux host, extension 1.28.0, creds-mcp 0.13.0):

1. `start` did nothing: ssh runs a remote command in a non-login shell, so `~/.profile` is not read, `claude` (in
   `~/.local/bin`) is not on `PATH`, and the pane ends at once with status 127. tmux's global `PATH` did not help.
2. The session tab is `Creds SSH: <folder> / <entry> [<session>]`; the owner wants no folder on a session tab.
3. A consumer (coai) wants to name the Claude session and choose its id, to resume it later.
4. It also wants to end a session on the host, with the person's consent, so a removed session does not keep running.
5. The extension did not replace its own `bin\creds-mcp.exe` while two copies ran: Windows cannot overwrite a running
   program, but can rename it.

## 2. What the code does today

| # | Fact | Where |
|---|---|---|
| F1 | The remote command is `tmux new-session -A -s <name> [-c '<folder>'] -- claude [--resume <id>]` | `sshSessionCommand.ts:112-123`, `sshSessionStart.ts:101-105` |
| F2 | The repository already has one builder of "run this in the login shell": `exec ${SHELL:-sh} -l -c '<inner>'` | `remoteLaunch.ts:241` |
| F3 | The session tab's title is built with the folder, as every SSH tab | `terminalTitles.ts:62-65` |
| F4 | `start` has `program`, `resume`, `folder`; the C# copy of the rule is word for word | `sshSessionStart.ts:34-105`, `src_mcp/src/SessionRule.cs` |
| F5 | The terminal action opens a terminal through `connectEntity`; `creds_exec` runs one command over `execOverSsh` | `sshUseActions.ts:397`, `:474` |
| F6 | Each action is one `UseAction` with its own consent verb; a new one is listed in the rung table and the broker contract | `useActions.ts`, `mcpEntries.ts`, `emit-contract.mjs` |
| F7 | An install copies the new file beside the target and renames it over the target | `binaryInstaller.ts:160-175` |

Measured on tmux 3.6 (2026-12-28, a private server, the form of D1): a command of several arguments is executed directly;
`claude` on the `PATH` of `~/.profile` only is found and gets its arguments in the folder; with no `claude` the pane ends
with status 127. An attached client whose only pane ends prints `[exited]` and exits 0, today and with D1: the 127 is the
pane's, not the tab's.

## 3. Decisions

**D1. A `start` runs through the account's login shell.** The new-session command becomes

```
tmux new-session -A -s <name> [-c '<folder>'] -- /bin/sh -c '<exec ${SHELL:-sh} -l -c '\''exec claude [...]'\''>'
```

The inner part is `loginShellCommand('exec claude …')` (F2, reused), and the whole of it is ONE single-quoted word. `/bin/sh`
is there because the text ssh sends is read by the account's shell, which may be fish or csh and does not know
`${SHELL:-sh}`: every family reads a single-quoted word the same way. tmux runs the three arguments directly; in the pane
`SHELL` is tmux's `default-shell`, the account's shell, and `sh` when empty. No word of a caller's is new in kind: program,
id, name and folder are checked against their alphabets first, nothing is escaped that a caller wrote, and no `"` is added
(the Windows client refusal of a `"`). Without `start` the command is unchanged.

**D2. A session tab has no folder:** `Creds SSH: <entry> [<session>]`. The folder still gives the tab its colour. Every other
title is unchanged.

**D3. Three more fields of `start`,** checked in both copies of the rule:

- `name`: the alphabet and length of `session` → `--name <name>`. Allowed with `resume`, with `sessionId` and alone
  (`claude --resume <id> --name <name>` is accepted by 2.1.358).
- `sessionId`: 8-4-4-4-12 hexadecimal digits, sent in lower case → `--session-id <id>`.
- `resumeIfSaved`: a boolean, only with `sessionId`: "resume that conversation when it was saved, else start a new one
  with that id". The login shell then runs `claude --resume <id> [--name n] || exec claude --session-id <id> [--name n]`.
- `resume` and `sessionId` together are refused.

Measured 2026-12-28 on Claude Code 2.1.358, no tmux, a throwaway HOME, no credentials, the API at a closed port: `--resume`
of an id never saved prints "No conversation found with session ID" and exits 1, in print mode and in a terminal (no
picker); a saved id resumes; `--session-id` of a saved id is refused ("already in use", exit 1). So the fallback can
neither overwrite nor fork a saved conversation: if a resumed Claude later ends with an error, the second command is refused
and the pane ends.

Judged in order: a session, a mode that starts, the shape, program, resume, folder, name, sessionId, resumeIfSaved, both
ids. The answer echoes `start` with the new fields. The echo is the request as the window checked it, not proof that Claude
got it: a session that already exists is only attached, and the tool description says so. A window older than this refuses
the new fields by its own shape sentence before anything opens; `creds-mcp` recognises it and says the window is older.

**D4. Ending a session is a new tool, `creds_end_session { entry, session }`,** with its own action `endSession`:

- A new action is refused by every older window, also one older than `session` itself, which would ignore a `sessionMode`
  and open a plain terminal. A new tool is visible in `tools/list`.
- The action is on the `use` rung (the entry's use switch and consent setting, as for the terminal and `creds_exec`), is not
  served over a bridge, and has no CLI verb. The consent sentence is `end a tmux session on "<entry>"`; the summary says the
  session and that every program in it stops.
- The window runs `tmux kill-session -t '=<session>'` through `execOverSsh` (same credential, jump host, pinned host key,
  exec slot, 30 s limit, key file removed), with agent forwarding off. No terminal opens.
- The answer is one of the outcomes below, `{ session, outcome, exitCode, reason? }`. `reason` is fixed text; the host's and
  ssh's output are not passed on (ssh's can name a local path). A refusal before ssh starts for another cause (no entry, a
  switch off, no credential, no slot) is `{ error, hint }` as for every tool.

| What happened | `outcome` | `exitCode` | `reason` |
|---|---|---|---|
| exit 0 | `ended` | 0 | absent |
| exit 1, and tmux says "can't find session", "no server running" or that its socket is not there | `not_there` | 1 | the host has no session of that name, or no tmux server is running |
| exit 1 with any other text | `failed` | 1 | tmux could not end the session; it may still be running |
| exit 127 | `failed` | 127 | tmux was not found on the host |
| exit 255 | `unreachable` | 255 | ssh could not connect or authenticate |
| the 30 s limit | `unreachable` | null | no answer in time; the session may or may not have ended |
| anything else | `failed` | the code or null | the command did not finish successfully |
| the person said no, or nobody answered | `declined` | null | the window's sentence (made by `creds-mcp` from the refusal) |

`creds-mcp` tells "declined" from a switch that is off by the fixed sentence of a refused grant (and the
`consent_timeout` code); a test holds the two copies of the sentence together. An older window answers `not_supported`, or
asks for a higher switch (its rung table fails closed); `creds-mcp` adds "the window may be older" to that hint.

**D6. `tools/list` declares the fields of `start`:** its schema gets `properties` (`program` with its one value, `resume`,
`folder`, `name`, `sessionId`, `resumeIfSaved`), `required: ["program"]` and `additionalProperties: false`, set through the
SDK's schema transform. The parameter stays a JSON node, so the window's words, not a binder, refuse a wrong shape.

**D5. An install replaces a running program by renaming it aside.** When the rename over the target fails with `EPERM`,
`EACCES` or `EBUSY` and the target exists, it is renamed to `<name>.old-<milliseconds>-<version>` (the time of the rename, so the newest is the one with the greatest number), the new file takes its place,
and the person is told to restart what runs it. If the second rename fails, the old file is renamed back, and only when no
file has appeared at the target meanwhile (another window's install). `*.old-*` files are removed after an install, after a
removal and when the window starts; one still in use stays for the next time. At window start, first, a binary recorded as installed
whose file is missing (the window died between the two renames) gets its newest `.old-*` file back, and only then are the
others removed.

## 4. Build order

1. TDD the session command and `start` checks (TS), then `SessionRule.cs`, then the parity leg.
2. The title.
3. Ending: command, action, rung, contract, the tool and its outcomes.
4. The installer.
5. The `start` schema, tool descriptions, contract, help ×5, `research/`, changelog.

## 5. Test plan

- Unit: the exact command strings (every system); the generated command run by a REAL `/bin/sh` with a fake `tmux` that
  executes what follows `--` (POSIX only, skipped on Windows with the reason), an owned temporary `HOME` (the leftovers
  helper) whose `.profile` alone puts a fake `claude` on `PATH`, and a cleared environment: no tmux server is touched;
  `creds-mcp` fed the exact refusal sentences of the shipped window (1.28.0) for the new fields; the refusals of the new fields in both languages; the title; the end action (command, consent verb and
  text, outcome per exit code, no terminal), the tool (declined, switch off, older window), the `start` schema as emitted; the installer with a rename that fails as Windows does, its
  rollback, the removal of aside files and the restore at window start.
- `itest:session-terminal` (CI, real sshd and a private tmux socket): the fake `claude` moves to the `PATH` of `.profile`
  only (red on the old command), `sessionId` + `name` arrive, and `kill-session` ends the session once and says it is not there after (the rig's own private socket).
- `creds-mcp-itest`: the parity leg with the new fields.
- Windows CI (`runner lifecycle · windows`): a real running program (a copy of node) stands at the target, the install
  replaces it, the replacement is in place, and the aside file goes once the program has ended.
- Not automatic: the same from a real VS Code window with a real `creds-mcp.exe`; a fish or tcsh account.

## 6. Growth

`*.old-*` files in the extension's `bin` folder: at most one per update made while the program ran (about the size of the
binary each), removed at the next window start or install once no process holds it. Interrupted between the two renames:
the next install finds no target and installs afresh.

## 7. Limits

- A login profile that reads the terminal or replaces the shell (an unguarded `exec tmux`) runs before `claude`.
- tcsh and csh do not take `-l` with `-c` as a login shell; they read `.cshrc` anyway.
- Ending stops every program of the session, whoever started it, and another window attached to it loses its tab.
- "Once every 12 hours" covers ending a session as it covers every use of the entry.
- `resumeIfSaved` shows Claude's "No conversation found" line for a moment before the new conversation starts. It needs a
  login shell that knows `||` (every current one).

## 8. Definition of Done

- [x] The five points of §1 have tests seen red first; `npm test` and the .NET test executables are green where they run (§9); CI gates the merge.
- [x] The tool description, contract, help in five languages, `research/` and the changelog say what is true.
- [x] coai plan and code rounds resolved.
- [x] Nothing released.

## 9. Deviations and what was not checked

- The aside file is `<name>.old-<milliseconds>-<version>`; the version is `unknown` when no install was recorded.
- The window-start tidy takes plain paths and no editor object, so that registering the commands asks nothing new of the editor.
- `creds-mcp-itest` also drives `creds_end_session` through the real binary and broker: the wire, "declined", and a window
  without the action.
- `itest:session-terminal` runs in CI only. It was not run where this was written: its product commands carry no socket of their
  own and rely on `TMUX_TMPDIR` of the rig's sshd, and that machine runs inside its owner's tmux server.
- Two `ParentWatchProcessTests` fail on the WSL machine this was written on (the binary detects WSL and looks for
  `creds-mcp.exe`); CI runs them on a plain runner.
- From the pull request's review: csh and tcsh refuse `-l` beside `-c` (run in a container, with `sh`, `bash`, `zsh` and `fish`, which
  take the line), so for them the login shell of a start is `sh`; ending a session forwards nothing of the person's; "not there" is read
  from the last line of the error output; a renamed-aside file is put back by a hard link or an exclusive copy, never over a file; an install
  or a removal clears only its own program's aside files.
- Not checked: a real VS Code window on Windows with a real `creds-mcp.exe`.
