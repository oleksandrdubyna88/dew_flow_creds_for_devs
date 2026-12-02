# Side findings of the Remote Bridge pilot check (2026-11-27)

> Status: **items 1, 4 and 5 done (2026-12-02); 2 and 3 open.** Stub of 2026-11-27. Found during the owner's check of the 72-hour slice (M7,
> [PLAN_remote_bridge_scoped.md](PLAN_remote_bridge_scoped.md), *M7 record*). All of them are older than the slice; the slice's own
> findings (F-M7-1, F-M7-3) stay in that plan.

## 1. Lock is one-way on a computer with no sync location (F-M7-2)

*Lock Vaults* sets an in-memory mark (`src_vs_code/src/lockState.ts:27`, through `vaultKeys.ts:193`). *Unlock Vault (Security
Key)…* reads the vault file from the account's sync location first, and with none it answers `No vault stored for <email> yet.`
(`src_vs_code/src/commands/keyCommands.ts:349-351`; the transport is `undefined` when `nasPathFor` is, `transportFactory.ts:91-93`).
So on a computer whose accounts have no sync location, nothing clears the lock but a new window. The account list of the unlock
(`dialogs.ts:127`) also offers accounts that have no vault. Since the bridge flow makes a lock close a bridge, this now stops an
agent's work until every window is closed.

Fix ideas (none chosen): an unlock with no vault file clears the lock after a person's gesture (the lock guards the cached key and
the Sync PIN, and neither exists then); or the list shows only accounts with a vault and says why the others are missing.

**Fixed on PR #400 (2026-12-01), the first idea:** `src_vs_code/src/noVaultUnlock.ts` asks "Unlock anyway?" when no account of
the window syncs, and names the account that syncs when one does (tests NV1-NV9). **Done:** #400 merged 2026-12-01 (2c67b373),
and #392 took it with NV10 (the unlock brings a closed bridge back).

## 2. *Run with Secrets* closes its terminal as the command ends

A short command (`echo`) opens the masked terminal, runs, and the terminal is gone before a person can read the output
(`src_vs_code/src/maskedTerminal.ts`, the `closer` event, `:150-184`; its comment at `:129` says the terminal reports the exit code
rather than vanishing). Seen on Windows, VS Code, 2026-11-27.

## 3. A bash script run from the tree on Windows

The run typed `bash 'c:\Users\…\keys\<pid>\script-<id>.sh'` into PowerShell. On this PC `bash` is WSL's, which reads the backslashes
as escapes: `No such file or directory`. The trust modal before it still recorded the first run, so an agent's bridged run worked.

## 4. An open CodeQL thread on #392 blocks its merge

Code scanning alert 80 (2026-11-26, "Unsafe shell command constructed from library input") sits on
`src_vs_code/src/commands/dbContainerCommand.ts:29`: the recipe path built from `extensionPath` reaches `runBounded`. That call
passes `shell: false`, and `spawn` gets the path as one argument of an argv list (`containerDb.ts` `buildArgv`), so no shell reads
it. Read on 2026-12-01: it looks like a false positive. `main` requires every conversation resolved, so #392 cannot merge while it
is open. Before the merge: the owner dismisses the alert as a false positive (or says how), and the thread is resolved.

**Done (2026-12-02):** the owner chose to dismiss it; alert 80 is dismissed as a false positive with that reason, and GitHub resolved its
thread on #392.

## 5. The integration check "leg 0: the master … are gone" can fail by a race

CI run 46742035117 (#392, 5b2d11a6, a docs-only commit, 2026-12-01) failed the required job *typecheck · test · package* on one
check: `leg 0: the master, its session and K1 are gone` with `{"error":null,"alive":[],"masterAlive":true,"gone":true}`. It passed
on the seven runs before it. `endServer` (`src_vs_code/scripts/itestServing.cjs:172`) sends SIGTERM to `clients` (the master), but
`noneAlive` waits only for `list` (the listener's descendants), so the check in `src_vs_code/scripts/itestListenerStop.cjs:93` can
read the master while it is still stopping. The job was re-run.

Fix idea: `endServer` waits for `clients` too (the same TERM → KILL steps for `[...list, ...clients]`), each by its recorded start time.

**Fixed on #392 (2026-12-02), that idea:** `endServer` waits for `[...list, ...clients]` and sends TERM, then KILL, to what is left of
both. Test ES1 in `src_vs_code/src/test/itestEndServer.test.ts` (red before the fix: "endServer answered while the client still ran").

## Test plan

- 1: a fake transport with no location: lock, then unlock → the lock is cleared after the gesture (or the list leaves the account out,
  by the fix chosen). RED first.
- 2: the masked terminal stays open after the child ends until a key or a close (a test on the pseudo-terminal's `close`).
- 3: on Windows, a bash script's path given to WSL's `bash` is a `/mnt/<drive>/…` path, or the run says that no bash is usable.
- 4: none (a decision on an alert); the existing `dbContainerCommand` tests hold that the build runs with `shell: false`, if they do,
  and one is added if they do not.
- 5: a client that ignores SIGTERM for 1 s: `endServer` answers only after it is gone (or after the KILL), and `alive(master)` is
  false at the check. RED first: the same client with today's `endServer` is still alive at the answer.

## Definition of done

Each item has its fix and its test, the CHANGELOG names it, and this file moves to `research/`.
