# PLAN — SSH Connect brings a dead tab forward: ssh ended, the shell stayed

> Status: **not started, 2026-12-05.** A stub: it records the defect and the fix ideas, so the work is not lost.
> Scope: the person's SSH Connect and the agent's `creds_open_terminal` without a session
> (`src_vs_code/src/terminalManager.ts`, `sshConnect.ts`), their tests and the help. Found by
> [PLAN_open_terminal_attaches_a_session.md](PLAN_open_terminal_attaches_a_session.md) (D1 and Q8), which fixes it only
> for a call that names a tmux session. Nothing is scheduled.

## Symptom

SSH Connect types the ssh line into a local shell (`src_vs_code/src/terminalManager.ts:62-65`). When ssh ends (the
connection drops, the host restarts, the person types `exit`), the tab stays at the local prompt. The next Connect of
the same entry finds a terminal of that entry with no exit status and only shows it
(`terminalManager.ts:51-58`). So the person, or an agent, gets the dead tab and no connection. Measured for the
agent's call by the coai spike on Windows, 2026-12-05 (reported by the lead); the person's click runs the same code
(`sshUseActions.ts:484-497` calls `connectEntity`).

A second effect: the key file of that terminal stays on disk until the tab closes (`sshConnect.ts:133-138`), which is
after ssh has ended.

## Why it is not fixed with the session terminal

A session terminal runs ssh as its own process, so the tab closes with ssh. A person's Connect must keep its shell:
the person reads ssh's own error text there, and other roads type a second line into a shell that stays (the password
terminal, `sshConnect.ts:169-189`; the linked Terminal entries, `remoteLaunch.ts:247-250`).

## Fix ideas, none chosen

1. Learn the end of the ssh command through the terminal's shell integration, and mark the terminal as ended.
2. Type a line that ends the shell after ssh when ssh ends with a code that is not 0, after a pause so the error can be read.
3. On a second Connect, ask: show the open tab, or open a new one.
4. Run ssh as the process for every Connect, and keep the tab open at exit by other means, if VS Code has one.

Each idea needs a measurement on Windows PowerShell 5.1, on `pwsh` and in a WSL window before a choice.
