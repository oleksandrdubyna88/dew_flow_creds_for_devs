# PLAN — the M7 findings the bridge flip must answer: the lock's hold, two windows on one restore, the alias, the frozen holder

> Status: **in progress, 2026-12-04** — L, F, T, D, H and the P3 probe line built on branch `docs/bridge-m7-findings` and passed the
> coai code gate (fixes below); open: the pilot VSIX, the owner's checks, the A fix after P3, Q1 and Q2, the PR. Scope: the VS Code extension's Remote Bridge ownership and lock handling
> (`src_vs_code/src/windowLock.ts`, `bridgeSessions.ts`, `scopedBridgeOpen.ts`, `bridgeCloseAnywhere.ts`, `lockState.ts`,
> `vaultKeys.ts`) and one flaky test. It answers findings F-M7-1, F-M7-3, F-M7-6 and F-M7-7 and the F-M7-8 follow-up of
> [PLAN_remote_bridge_scoped.md](PLAN_remote_bridge_scoped.md) (§ *Findings that the flip must answer*). Its parent's E4.1 (the switch
> on, `onStartupFinished`) waits for this plan and for check 3.

## Symptom and goal

The owner's check M7 (2026-11-27 to 2026-12-02) passed except check 3. That check was not run because no SQL Server was available. The
check left five findings that the flip must answer. The bridge shipped in extension 1.25.0 (2026-12-03) behind the switch, which is off,
so no user reaches these defects yet:

1. **F-M7-1:** a window whose vault locks keeps the owner lock. Its bridge stays down, and another window that is unlocked cannot take it ("kept by another window").
2. **F-M7-6:** after a VS Code restart, the vault opens with the stored Sync PIN and the bridge comes back. The owner saw that as
   "unlocked by itself".
3. **F-M7-7:** at one start (2026-12-02 11:56 UTC), both windows restored the same bridge.
4. **F-M7-3:** an alias enabled in a window that does not hold the bridge is not served through the bridge (`creds ls` → "no entry is
   enabled for the CLI yet").
5. **The F-M7-8 follow-up:** a window that freezes for more than 15 s while it holds a bridge with no board entry can be closed "here" by
   another window. The person is told the bridge is closed and its restore record is dropped, but the frozen holder thaws and keeps the bridge up.

Goal: each of these has a fix with a test that is RED before the fix. A pilot VSIX of the fixes goes to the owner for the checks named
under *Owner's checks*. Then the parent's E4.1 can go.

## Why each happens (verified in the code, 2026-12-04, main `e82bd86a`)

### F-M7-7: a stale break that moves a live claim

`WindowLock.take` (`windowLock.ts:100-106`) does `claim` (a `mkdir`), and when that fails, it does `breakIfStale` and claims again.
`breakIfStale` (`:163-176`) reads the age, decides, then renames `dir` aside. The decision and the rename are two steps, and the rename
moves **whatever is at the name now**:

1. After a reboot, the old lock folder of the bridge is still there, and its `holder.json` is old (stale).
2. Windows A and B start together. Both `mkdir` calls fail. Both windows read the old holder and both decide that the lock is stale.
3. A renames the old folder aside, removes it, `mkdir`s a new one and writes its holder. A holds the lock.
4. B then does the rename it decided in step 2. The rename succeeds, because a folder (A's new one) stands at the name. B removes A's
   live claim, `mkdir`s and writes its own holder. `take` returns a `Holding` to both windows, and both restore (`scopedBridgeOpen.ts:212-229`).

The header comment (`:31-38`) says "only one rename can succeed". That is true only while nothing has been claimed in between.

A second, smaller gap is in `claim` (`:134-151`). The `mkdir` and the holder write are two steps. Between them a reader sees no holder and
falls back to the folder's creation time (`heldSince`, `:186-189`). **Probed and ruled out as the F-M7-7 cause (2026-12-04, the owner's
Windows host, NTFS):** a folder created again with the name of a folder that was renamed or deleted 3 s before gets a **new** creation
time. Windows tunnels the creation time of files only, not of folders (the same probe showed it for a file). So the fallback reads
fresh, and the gap alone does not break a live claim. The gap does matter in one case: a holder write that lands in **another** window's
folder. If A's folder is moved aside between A's `mkdir` and A's `write`, A's draft and rename go into whatever folder stands at the
name.

### F-M7-1 and F-M7-6: the hold of §4.7 was not built

On a lock, `extension.ts:274` calls `bridgeSessions.lockAll()` (`bridgeSessions.ts:210`). Each session goes to `locked` and waits. Its
owner lock stays held and keeps beating, so no other window can claim the bridge (F-M7-1). The lock is a mark in memory only
(`lockState.ts:27`), so after a new start nothing says that the bridge was locked, and the restore runs at activation (F-M7-6).

The parent plan's §4.7 and the owner's Q9 (2026-11-06) decide what should happen:

- A lock closes the bridge, **writes a hold**, and then lets the owner lock go.
- No window claims a held bridge until a person acts **in that window** later than the hold. The act can be an unlock, a touch of the
  vault, or *Reopen* on the row.
- A reload or a VS Code restart clears nothing.
- A reboot clears an `idle` or `person` hold. On a machine with Fast Startup, only *Restart* counts as a reboot.
- A `corporate` hold ends only when the server lifts the block or on *Close*.

The slice built none of this, so this plan builds it, scaled to the slice: one owner lock per bridge (the folder lock, not the named pipe
of §4.7; that change is in *Deviations from the parent*).

F-M7-6's other half is the **vault's** lock mark. Should the vault itself stay locked after a VS Code restart? Q9 does not decide that,
and the owner did not either. This plan does not change it (Q1 below).

### F-M7-3: not found in the code yet

`aliasMap()` reads `context.globalState` at each call (`extension.ts:162-171`), and `resolveAlias` and `listAliases` call it each time
(`:528-532`), so there is no stale copy in this extension. Two candidates remain, and neither is verified:

- (a) The holding window's extension host does not see another window's `globalState.update` until a reload.
- (b) The bridge's scope filters the listing (the aliased entry was outside the bridge's scope).

The fix waits for the probe P3.

### The F-M7-8 follow-up: a stale holder read as "released"

`bridgeCloseAnywhere.ts:48-67`: with no board entry, `lockOf` reads the lock. A holder that has gone more than 15 s without a beat
reads as `released`, so the bridge is closed "here" and its restore record removed (`removeOptIn`). A frozen window that thaws finds its
lock still its own (nobody took it) and keeps its session.

## Design

### L — the lock that cannot move a live claim (F-M7-7)

1. **Claim whole, or not at all.** `claim` builds the claim aside, `<dir>.claim-<id>/holder.json`, and then `rename`s that folder to
   `dir`. Readers never see a claim without a holder, so `heldSince` loses its creation-time fallback for new claims. A folder left with
   no holder by an older build is still read by its creation time; the probe above shows that this time is fresh.

   The rename must fail when `dir` exists. Probe P1 measures this on Windows, in VS Code's own Node (`ELECTRON_RUN_AS_NODE`), and on
   Linux. Linux `rename(2)` replaces an **empty** target folder, so on Linux the claim is a `mkdir` of `dir` followed by a rename of the
   holder file into it. Only the Windows road depends on P1.

   The decision is written before the probe:
   - If P1 shows that a rename onto an existing folder fails on both platforms with `EEXIST`, `ENOTEMPTY` or `EPERM`, the claim is the
     rename.
   - Otherwise the claim stays a `mkdir`, and step 2 alone carries the fix.
2. **Check what the break moved.** `breakIfStale` remembers the holder it judged, `{ id, at }`, or "none" with the creation time. After
   the rename it reads the holder in the folder it moved aside:
   - If it is the judged one, the break goes on (remove the folder aside, claim).
   - If not, the break moved a **live** claim. It renames that folder back to `dir`, makes no claim, and `take` answers `undefined`. If
     the rename back fails because a third window claimed in between, the folder aside stays in place. The victim finds out at its next
     beat (`holds` → false) and closes, and only one window owns the lock.
3. **A claim that came through a stale break waits before it serves.** With three windows, B can move A's live claim aside and a third
   window C can claim the free name before B renames A's folder back. A then still runs until its next beat. So a `take` that succeeded
   only after a break waits `HEARTBEAT_MS` + 1 s and checks `holds` again before its session connects. A window that is not frozen
   learns at that beat that it lost the lock and closes, so two bridges never serve at once except behind a frozen host, the residual
   race the header already states.
4. **A holder write into a moved folder (the `mkdir` road).** `claim` turns a write that failed because its folder was moved into
   `undefined`, not a throw, and claims only when `holder.json` reads back its own id. *As built (2026-12-04):* a read-back cannot see
   the other case, a write that lands in the folder now at the name and replaces that window's holder. That window is always one that
   broke in, so the wait of step 3 is what protects it: it finds the lock is not its own and serves nothing. A test pins it. On Windows
   (the place road) the case cannot happen.
5. The header comment states the residual race as it now is.

### H — the hold (F-M7-1, F-M7-6), the slice's part of §4.7 and Q9

- **Where:** `<storage>/bridges/holds/<sha256(key)[0:32]>.hold` and `….corporate.hold`. The content is
  `{ key, cause, accountId?, lockedAt, uptimeAtLock }`, written as a draft and then renamed. The folder is the one every window shares.
- **Who writes:**
  - `VaultKeys.lock(cause)` gains a cause: `idle` for the auto-lock, `person` for *Lock Vaults* (`lockNow.ts`), and `corporate`
    (`evictAndLock`, `corpBindingWiring.ts:151`) carries the account.
  - The cause decides which records get a hold. `idle`: each bridge this window owns. `person`: every restore record (`BridgeOptIns`).
    `corporate`: every record of that account, in its own file.
  - The hold is written **first**, before any session closes. A crash in the middle then leaves a hold, not an open bridge.
- **What the lock then does:** each held session closes (`close`, not `lock`), and its owner lock is released. The restore record
  **stays**: a lock is not a *Close*. The board then shows the bridge as gone. The row of a held bridge reads "locked at <time>; unlock or
  touch the vault here, or Reopen", with a *Reopen* action, and "the account is blocked" for a corporate hold.
- **The holder obeys a hold written by another window:** at each beat (`bridgeSessions.ts`, `whileOurs`) the holder reads the hold file
  of its key. A hold that it did not write closes the session as above, within one beat (4 s).
- **Claim predicate clause 5:** `restoreOne` (`scopedBridgeOpen.ts:220-229`) and *Open* skip a held key unless the hold is cleared. An
  `idle` or `person` hold is cleared (the file removed) when either:
  - (a) A **person's act in this window** is later than the hold. An unlock, a touch or *Reopen* qualifies; an agent's call does not.
    Later is compared on `os.uptime()` within one boot, so `LockState` records the uptime of the last person's act next to the idle clock.
  - (b) **A reboot:** `os.uptime() < uptimeAtLock`, read on Windows only. Under WSL, in a container and on macOS the reading is refused
    and counts as held.

  A `corporate` hold is cleared only when the account reads active again (`lockedReason === ''`) or on *Close*. A malformed hold or a
  failed uptime read means held.

  **Clearing (a) is a reading, not a removal.** Each window decides for itself, at each evaluation, that the hold is older than its own
  last person's act, and the file stays. A newer hold that another window writes has a larger `uptimeAtLock` and is held again at the
  next evaluation, so no window can delete a hold it did not read. Only *Close* removes a hold file, and so does the sweep of a hold that
  reads as from an earlier boot (b). A reboot that the uptime misses (the new boot has run longer than the old one had at the lock before
  any window evaluates) reads as held, and the row offers *Reopen*. That miss fails toward held, as §4.7 decided, and it has a test.
- **Arming the idle clock (D18):** `LockState.armIdleClock(now)` does `lastActivity ??= now` and nothing else. Every claim calls it, so a
  restored bridge on an untouched window still locks after `autoLockMinutes`.
- **Triggers:** a restore runs at activation and at every unlock (as today), and also after a hold is cleared by a touch or by *Reopen*.
  The 30 s takeover poll of §4.7 stays deferred, as in the slice.
- **Close** removes the hold with the record.

*As built (2026-12-04), changed from the text above:*
- *Reopen is Open.* No separate *Reopen* action: *Open Remote Bridge…* is a person's act in that window (`noteUserActivity` before the
  open), so the hold no longer stands there, and Open asks for the scope as usual.
- *A touch clears the hold at the next trigger.* A touch is recorded at once, but the restore runs only at activation, at an unlock and
  at Open; a touch alone does not start a restore.
- *A corporate lock* also holds this window's own other bridges, as an idle lock would, because the whole window is locked.
- *The holds are written only with the new flow on* (§4.5); with the switch off a lock does what it did before (`lockAll`).
- Tests: `bridgeHolds.test.ts` (clause 5), `bridgeHoldWiring.test.ts` (the order of a lock's steps, the causes, a hold that cannot be
  written, two windows on real files: B's *Lock Vaults* closes A's bridge at A's next beat; a mutation that drops the beat's read fails it).

### A — the alias (F-M7-3)

Probe P3 first: the pilot logs, at each bridged `creds ls`, the count of aliases it reads from `globalState` and the count left after the
scope filter. The owner enables an alias in the non-holding window and runs `creds ls` on the server. The fix follows from the probe:

- for candidate (a), read the alias map from a file in the shared storage folder, as the restore records already do;
- for candidate (b), show the person, when they enable an alias, that its entry is outside the open bridge's scope.

Either fix is a follow-up commit on this plan's branch. If the probe shows both counts non-zero and `creds ls` still answers "no entry",
neither candidate is the cause: the next step is a trace of the bridged `creds ls` from the server's request to the broker's answer, and
F-M7-3 stays open until the alias shows in the server's listing.

### F — the frozen holder (F-M7-8 follow-up)

`lockOf` reads a holder that is present but stale as `there` with that holder's id, not as `released`. Close then removes the restore
record **and** writes the close request for that acquisition. A holder that thaws reads the request at its next beat and closes. If the
holder never thaws, the request goes with the folder at the next claim. Nothing else changes.

*As built (2026-12-04), changed from the text above:* a stale holder is not always frozen. A window that crashed leaves the same
folder, and Close must still work for it, as on main. A request expires after `REQUEST_TTL_MS` (10 s), and a PC that slept
freezes a holder for hours. So:
- the holder writes its process id with each beat (`holder.json` `pid`);
- a stale holder whose process still runs (`process.kill(pid, 0)`) is asked like a live holder (`frozenHolder`, `bridgeBoard.ts`).
  Its restore record goes only when it lets the lock go, and the person is told *no answer* when it does not thaw within the wait;
- a stale holder whose process is gone, or that wrote no pid (an older build), is closed here, as on main.

A pid that a reboot gave to another process reads as alive, so Close answers *no answer* until a window claims the bridge again. That
fails toward *still open*. Tests: three cases in `bridgeCloseAnywhere.test.ts`; the frozen cases are RED on main.

### T — the TOTP test flake (side finding of #420)

`test/pinSlotMatrix.test.ts:173-179`: `shownAs` computes `now` and `now + 1500` **after** the viewer read. A code read just before a 30 s
boundary is then not in the set. The fix: the set is `now - 1500`, `now` and `now + 1500`. This is a test fix only.

### D — docs

- `research/PLAN_bridge_every_window.md` and F-M7-8 in the parent say "not released yet". The fix shipped in 1.25.0 behind the switch.
  *Done 2026-12-04.*
- Each finding in the parent gets a "fixed by" line when its fix merges.

## Deviations from the parent (§4.7)

- **The owner lock stays the folder lock** (`WindowLock`), made safe by L. It is not the named pipe of §4.7: the slice built the folder
  lock, the board (#412) reads it, and the pipe is not needed for one setup.
- **No 30 s takeover poll:** "A second window refuses ownership instead of taking it over" stays as the slice wrote it.
- **The `bridges/<hash>.json` restore record of §4.7 stays `BridgeOptIns`** (the slice's opt-in file).
- **A corporate hold is not lifted by an "active" reading in this build** (§4.7 clause 4 lifts it). A window's standing reads a cached
  policy, which can still say "active" after an eviction: the eviction comes from the login-key route, not from the policy. So only
  Close removes a corporate hold until a policy read newer than the hold is wired (a follow-up below).

## As built after the coai code gate and an independent review (2026-12-04)

- **A lost lock closes.** A holder whose beat finds its lock is not its own any more (a frozen host thawed, or three windows at once)
  closes its bridge at that beat (`bridgeSessions.ts`, `onLost`), and keeps its restore record. Before, it only stopped writing the board,
  and its connection stayed up.
- **A claim made during another window's break waits too.** A claim on a free name while a `.stale-` folder younger than the TTL stands
  beside it is marked `broke` and waits a beat before it serves (`windowLock.ts`, `markedIfBreaking`).
- **A removal never deletes a newer hold.** `removeIfUnchanged` moves the file aside, compares it with what was read, and puts a newer
  one back with a link (which never replaces a newest one).
- **A reboot that the uptime cannot read (WSL, macOS).** An uptime below the lock's still proves a reset, so a person's act in the new
  boot clears the hold in that window. Before, the hold outlived every unlock until the new boot ran as long as the old one.
- **A hold cleared by this window's act goes after a claim** (`clearAfterClaim`), so a reload restores the bridge again (D8). A newer
  hold, and any corporate hold, stay.
- **Open checks the hold** after its own person's act: a corporate hold stops it with a warning. A restore reads the hold again after its
  claim, and closes what a lock held meanwhile.
- **Failures are reported.** A hold that cannot be written is a warning the person sees. A close that fails after a hold is logged. A hold
  that cannot be read counts as held. A restore record that fails is logged and does not stop the others.
- **The log's words** name only what brings a bridge back (an unlock or Open in this window, or a Windows restart); a touch starts no
  restore, so it is not named.
- **T:** the TOTP check accepts only the codes of the periods between the moment before the viewer opened and now, so it cannot flake.
- **The first run on `windows-latest`** (dispatched on the branch, 2026-12-04) found one product fault and three test faults. The
  product fault: a lock folder's removal could fail with `ENOTEMPTY` while a file in it was still being written, so a Close could fail
  now and then on Windows; it now retries the codes Windows answers for a busy file (`fsp.rm` with `maxRetries`). The test faults: the fake
  filesystem kept `path.join`'s `\\` and the given `/` apart, one `mkdir`-road case took the Windows road, and six folder names were
  over the owner limit there.
- **Declined:** moving the settle wait into `WindowLock` for `leasedQueue` too. `leasedQueue` is not changed by this branch, and its race
  is the one main had; a follow-up below.

## Follow-ups (not in this plan)

- A corporate hold lifted by a policy read newer than the hold (§4.7 clause 4).
- `leasedQueue`: a taker that broke in waits a beat, as the bridge does. *Note (2026-12-04):* the wait alone does not close this race
  for `leasedQueue`. The bridge's wait works because the moved holder closes its bridge at its next beat (`onLost`). A `leasedQueue`
  holder whose claim was moved keeps running its write: its beat only stops refreshing. So the fix needs a way for that holder to stop
  or for the taker to see it still working (for example, the breaker keeps the moved claim folder when its put-back fails, and a taker
  waits while a young `.stale-` folder with a live holder stands beside the name). Design this with the follow-up, not as a copy of
  the bridge's wait.
- The `mkdir` road (Linux): a break that moves a folder between another window's `mkdir` and its holder write leaves no owner for one
  TTL. The bridge comes back at the next unlock or Open; Windows uses the place road and is not affected.

## Questions for the owner (with the default this plan builds under)

- **Q1 (F-M7-6, the vault).** Should the **vault** stay locked after a VS Code restart (a stored lock mark)? Or does the bridge's hold
  alone answer "unlocked by itself"? **Default: the hold alone.** The vault opens as today, but a bridge locked before the restart stays
  closed until a person acts (Q9). The other answer means a new vault behaviour beyond the bridge.
- **Q2 (check 3).** A SQL Server for the bridged query. **Default: a SQL Server 2022 container on the server the bridge reaches,
  listening on that server's `127.0.0.1` only**, test data only, a throwaway password kept in the vault, and the container removed after
  the check. *Corrected 2026-12-04:* the first default put the container on the owner's PC with `wslc`. That cannot work: a bridged
  query runs `sqlcmd` on the server, which connects to the database itself (the parent's §9 database line), and a `wslc` port is
  reachable only on the PC's Windows loopback. What runs the container on the server is the owner's choice.

## Build order

1. P1 (the rename probe) and RED tests for L. Then L. *Done 2026-12-04:* P1 measured `EPERM` for a folder renamed onto an existing
   folder (empty or not) in VS Code's Node 24 on Windows, and Linux replaces an empty target; the race test is RED on main and green with L.
2. RED tests for F, then F. T and D in the same branch.
3. H: the hold store (pure, with the clock, the uptime and the files injected), the lock cause, clause 5, the beat's read, the row and
   *Reopen*, `armIdleClock`, all with tests.
4. The P3 log line. A pilot VSIX from the branch (`scripts/build-pilot.mjs`), installed on the owner's PC on the owner's word.
5. The owner's checks below. The A fix follows from P3.
6. The coai code gate, the PR (over the cap: it needs the owner's word), CI, then the merge on the owner's word.

## Test plan

- **L:**
  - W-race: two `WindowLock`s on one real folder with a stale holder. B's read is held between its decision and its rename while A
    completes its break and claim. After that, exactly one `take` returns a holding, and A's holder file is intact. RED on main.
  - The rename back when a third window claimed: the victim's `holds` is false at the next beat, and the third window's session does
    not connect before that beat (the wait of step 3), driven through `BridgeSessions` with three windows.
  - A write into a folder that was moved: `claim` answers `undefined`.
  - The same tests on `windows-latest` (CI) for the rename semantics. *As built:* a step of `ci · extension`'s `runner-windows` job runs the lock, race, hold and
    Close tests there.
- **H:**
  - The hold written before the close. A crash after the hold leaves a hold.
  - `idle` holds only the bridges this window owns; `person` holds every record; `corporate` uses its own file and is never cleared by
    a touch, *Reopen* or a reboot.
  - Clause 5 with the injected uptime:
    - a person's act later than the hold clears it;
    - an agent's call does not;
    - a reload does not;
    - a newer hold written after a window's person's act is held again in that window (the file is never removed by a clear);
    - a new boot that has run longer than the old one had at the lock reads as held, and *Reopen* clears it;
    - `uptime < uptimeAtLock` clears an `idle` or `person` hold on Windows;
    - under WSL the reading counts as held;
    - a malformed file counts as held.
  - A holder that reads another window's hold at its beat closes within one beat and keeps the restore record.
  - `armIdleClock` sets an unset clock only.
  - Two windows (BB-style, real files): A locks, and B with no person's act does not restore; B unlocks, and B restores.
- **F:** a stale holder with no board entry. Close writes the request and removes the record; a thawed holder closes at its next beat.
- **T:** the TOTP case at 29.9 s into a period passes. *As built:* the check accepts the codes of the periods between the moment before
  the viewer opened and the check (see *As built after the coai code gate*). No product code changes.
- The whole suite (`npm test` in `src_vs_code`) and the public-hygiene check before each push.

## Owner's checks (on the pilot)

1. Two windows, one bridge. *Lock Vaults* in the non-holding window: the bridge closes within 5 s. The other window does not take it.
   Unlock in the locked window: the bridge comes back there. The other window was never locked, so it has no unlock: *Open* there brings
   it back. (F-M7-1)
2. Lock, then restart VS Code (not Windows): the bridge stays closed until an unlock or *Open*. Lock, then *Restart* Windows: the
   bridge comes back by itself (Q9). (F-M7-6)
3. Five restarts of VS Code with two windows: each time exactly one window logs *restoring*, and the other logs "kept by another window". (F-M7-7)
4. An alias enabled in the non-holding window, then `creds ls` on the server: the probe line is read from the log. (F-M7-3)
5. Check 3: a bridged `sqlcmd` query against the test SQL Server (Q2).

## Definition of Done

- L, H, F, T and D merged with their tests, each test RED before its fix. The A fix merged, with the probe's reading and the alias shown
  in the server's `creds ls` on the owner's PC.
- The owner's checks 1-5 pass on a pilot from the merged commit and are recorded in the parent's M7 record in the same turn.
- The parent's findings F-M7-1, 3, 6 and 7 and the F-M7-8 follow-up each say "fixed by" with the PR. This plan moves to `research/` as
  IMPLEMENTED.
- `research/module_extension.md` describes the hold and the lock as built, with its diagram.
- Nothing ships to users from this plan alone: the switch stays off until the parent's E4.1.
