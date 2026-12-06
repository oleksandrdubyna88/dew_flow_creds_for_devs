# PLAN — one gate for every sync cycle, and a status bar that shows a background push

> Status: **plan only, nothing implemented yet, 2026-12-05.** Open phases of issue #160 after the shipped slice ([PLAN_sync_says_what_already_happened.md](../research/PLAN_sync_says_what_already_happened.md)). Scope: `src_vs_code/src` — `syncManager.ts`, `syncIdle.ts`, `requestTime.ts`, `lockStatus.ts` / `statusBar.ts`, the wiring in `extension.ts`, the account-removal path, and their tests. No server, contract or vault-format change.
>
> Related docs: [module_extension.md](../research/module_extension.md), [module_tests.md](../research/module_tests.md),
> [PLAN_cross_window_write_coordination.md](../research/PLAN_cross_window_write_coordination.md) (one `globalState` shared by every window of a profile).

## 1. What is already built, and what is not

The manual Sync Now names the last recorded push when it finds nothing to do, an all-failed cycle prints no *finished* line, and the last-push record is removed with its account (`syncSummary.ts`, `pushLogOver` in `syncReminder.ts`, `stateKeys.lastPushKey`). Not built: the defects below, the status-bar line, and the rest of the account-removal cleanup. `file:line` references below are those of the plan as written on 2026-09-26 and are to be re-read before building.

## 2. Three defects in the cycle gate

All three sit in the same hundred lines of `syncManager.ts`.

**2.1 A manual Sync pressed during a running cycle is lost.** `syncAll` (`syncManager.ts:352-368`): when a
cycle is running, the call sets `rerunWanted = true` and **returns**. The rerun is `syncAll(BACKGROUND)` (the `PushTrigger` of the timers) — quiet, and
for **all** accounts even when the click asked for one (`syncNow(onlyAccountId)`, `:183-185`). A person who
clicks while the 5-second debounce cycle runs gets no answer at all.

**2.2 `await sync.syncNow()` can return before its own cycle has run.** The same early return resolves the
promise immediately, and three callers depend on it having finished:

- `commands/keyCommands.ts:298-299` and `:363-366` — *"Again after the sync, because whether a security key is
  registered is something only a completed cycle knows"*, then `refreshReadiness()` against a cycle that has not
  happened yet;
- `commands/accountCommands.ts:81-85` — reports the team rescan's refusals after a sync that may not have run.

**2.3 `pushAccount` runs a cycle beside the guard, not through it**. It calls
`syncProfile` directly (`syncManager.ts:193-199`), never through `syncAll`'s one-cycle-at-a-time rule. Its caller is
`projectFolderWiring.ts:88-93`, reached from `corpPolicyWiring.ts:50-51` whenever `refreshOrgPolicy` succeeds inside
`refreshReadiness()` (`extension.ts:452-478`). That runs on activation, after every unlock and lock, and at the top
of Sync Now (`accountCommands.ts:57`). None of these is coordinated with the startup, interval or debounce
`syncAll(BACKGROUND)` (`syncManager.ts:338`, `:337`, `:179`). So on an ordinary activation with a corporate account and
auto-sync on, two `syncProfile` runs for **one account** can overlap:
- they share `decryptedByHash`, `converged` and `securityKeyAccounts`;
- each reads the remote and then writes it, so the second `writeVault` silently discards the first.

This is the clobber the fail-closed comments at `syncManager.ts:547-558` exist to prevent, arriving by another door.


## 3. Owner decisions (2026-09-26)

| # | Decision |
|---|---|
| O2 | A click during a running cycle is **not lost**: it waits for that cycle, runs its own, and shows its result — keeping the account it asked for. |
| O3 | A **quiet status-bar line** shows that a background sync happened, with no toast. |

## 4. Requirements from the 2026-12-05 plan gate

These bind the one gate of §5.1 below. Each is a requirement, with the test that proves it.

- **Re-key through the gate.** *Set Sync PIN*'s re-key write and its follow-up sync run through the gate, so a background cycle that read the vault before the re-key cannot overwrite it, and the new PIN is saved here before the gate is released (§5.1); test: a PIN change overlapping a blocked background cycle.
- **A throwing cycle strands nobody.** A cycle's failure is caught inside the driver loop, settles that cycle with a failure outcome and hands off; test: a throwing cycle with a queued manual request.
- **Scope and trigger survive folding.** A scoped *Sync Now* for one account folded with an all-accounts background request keeps its own scope and trigger through running and reporting: the two queue apart (§5.1); test: a scoped manual request folded with a background one.
- **Credentials before the gate; a half-done re-key recovers.** A cycle that may prompt prepares its credentials before it is queued and re-checks the vault after the dialog (§5.1); a re-key whose PIN save failed stops that account's cycles until a retry succeeds (§5.1); tests as written there.
- **One window.** The gate is per window; cross-window coordination of the read-write cycle is out of scope (§4.2).
- **A stalled transport: open question for the owner (§4.1).** What a transport that never completes does to the gate is not decided; the requirement is written once the owner has chosen between the two options there. Whatever is chosen, no write overlaps another and dependent work runs on `settled`.

### 4.1 Open question for the owner — a transport that never completes

Today a transport can hang (an unreachable NAS share has no timeout; `ServerTransport` has `AbortSignal.timeout(60_000)` on each request). With one gate, a hung cycle holds the gate, and a bounded waiter wait (§5.1) frees the caller, not the gate. Two options; this plan does **not** pick one:

- **A. A safe cycle abort.** The cycle carries an abort that the transport honours, and it may fire only before a `writeVault` has started; a write already in flight is never aborted, and the gate stays closed until the aborted cycle's promise has settled, so no two writes of one account overlap. Cost: a signal through `VaultTransport`, a timeout per transport (the folder transport has none), and a new failure mode to test (aborted between read and write). **A bounds only a hang BEFORE `writeVault` starts** (a hung read, an unreachable share at the first access). A hang INSIDE `writeVault` still holds the gate for as long as it lasts, exactly as in B: A cannot abort a write in flight without risking a half-written vault, and it never overlaps a second write. Gain: a hung read or connect stops blocking sync after one bounded time.
- **B. A bounded wait only, no cycle abort.** Waiters are released at `QUEUED_WAIT_MS`; the gate stays held for as long as the transport hangs, later requests queue behind it and are released at their own ceiling, nothing is written twice, and dependent work waits for `settled`. The requirement is reworded to *waiters bounded, no overlapping write, dependent work on `settled`*; a hung share keeps blocking sync until it returns, as it does today.

A second question depends on the same hang: **what does `await syncNow()` mean when the transport hangs?** §5.1 says both that it waits for `settled` and that it returns `stillRunning` at `QUEUED_WAIT_MS`. Two contracts; not picked:

- **I. It returns at the ceiling (recommended).** `await syncNow()` resolves at most `QUEUED_WAIT_MS` **after its request was queued** with a `stillRunning` outcome and the toast *Sync is still running*; a caller that needs the finished state (`refreshReadiness()` after a security-key change, `reportTeamRefusals()`) awaits `settled` itself. No caller waits on a stalled share beyond the ceilings stated in §5.1 (*What the ceiling covers*), but every caller must know the difference. Recommended because it is today's behaviour (a caller that used to return does not hang), the dependent callers are few and named, and II would make a stalled share freeze the commands that call `syncNow`.
- **II. It returns only when the cycle has settled.** `await syncNow()` never returns a partial state, so the dependent callers stay simple; the person's *still running* toast is shown at the ceiling on its own, and a stalled share leaves those callers waiting for as long as it stalls.

Until the owner answers, the build of §5.1 can proceed with B's behaviour, which is today's behaviour plus the bounded wait; A is an addition on top.

### 4.2 Scope: one window, stated — cross-window coordination of the read-write cycle is a non-goal here

Checked in the code (2026-12-06). The gate of §5.1 is a field of one `SyncManager`, so it serialises the cycles of **one extension host**, and VS Code runs one per window. What already crosses windows is the lease under `storage.writes` (`LeasedQueue`, `windowLock.ts`; [PLAN_cross_window_write_coordination.md](../research/PLAN_cross_window_write_coordination.md)), and it covers the **local** state writes (nodes, tombstones, the account's removal, the last-push record) — the sync cycle's read of the vault file, merge and write of it **do not run under it**. And `FolderTransport.writeVault` replaces the whole file atomically (`nasFileWrite.ts`: temp file, then rename) **without checking a version**: of two windows that read the file and then write it, the second write replaces the first, and the first window's change is absent from the file until a later cycle of that window finds it missing and pushes it again (its own local state still holds it; the version-vector merge is what makes that cycle's push complete). **This plan does not close that.** It declares it out of scope for the same reason §2.3 is in: the defect §2.3 names is two cycles of one window racing on shared in-memory state (`decryptedByHash`, `converged`), which one gate fixes; two windows share no such state. Naming it here keeps a reader from taking the gate for a cross-window guarantee. Two things stay open and are listed, not claimed: whether the later cycle really repairs a clobbered write on the NAS path (a measurement, M4 below), and whether a cross-window gate would be a lease around the cycle's read-merge-write or a version check in `writeVault` — a separate plan, to be written if M4 shows a loss.

## 5. Design

### 5.1 One gate for every cycle — `syncManager.ts:193-199`, `:352-368`

**The state machine**, written out because a looser handoff leaves a window for a parallel cycle:

```ts
interface CycleRequest {
  accounts: ReadonlySet<string> | 'all';   // this request's own scope, never widened by another
  trigger: PushTrigger;                    // this request's own trigger; verbose is 'manual' alone
  operation: { kind: 'sync' } | { kind: 'rekey'; account: StoredAccount; newPin: string };  // the re-key is a gated operation
  waiters: Array<(outcome: CycleOutcome) => void>;
}
// One driver owns both:
private current: CycleRequest | undefined;   // the cycle that is running
private next: CycleRequest[] = [];           // what arrived while it ran: background requests folded per scope, every other one alone
```

- **One entry for everyone.** `syncNow`, `pullAccount`, the debounce, the interval, startup **and `pushAccount`**
  (fixes 2.3) all call `request(…)`. `syncProfile` has no other caller.
- **Two operations.** Every entry point but one runs the same two-way `syncProfile` (read the remote, merge, apply
  locally, write when needed). The exception is the *Set Sync PIN* re-key, `{ kind: 'rekey' }`, which the §4 requirement puts
  behind the gate: the person is asked for the new PIN **before** the request is made (the gate is never held across a
  dialog); the gated operation then reads the vault under the current credentials, writes it under the new PIN, and
  **saves the new PIN locally (`keys.savePin`) as its last step, before the gate is released** — so no queued cycle ever
  meets a vault on the new PIN with this machine still on the old one. **If the write succeeded and the local save
  failed**, the vault is on the new PIN and this machine is not, and the driver does not leave that to the next cycle to
  stumble on: the account goes into `pinOutOfStep` and the new PIN is held **in memory only**, never logged or persisted;
  the outcome is a failure that says exactly that (*the vault is now on the new Sync PIN, this computer could not save it;
  it will try again*); the save is retried **once at once** and again **at the start of every later request for that
  account**; **while the state disagrees, that account's cycles do not run** (they settle with the same message, not with a
  write or a prompt), other accounts are unaffected; the first retry that succeeds clears `pinOutOfStep` and the cycle runs.
  A restart loses the held PIN: the account is then simply locked on the new PIN, and the existing *Unlock…* offer is the
  recovery. Test: a `savePin` that fails twice and then succeeds, with a cycle queued behind the re-key. The follow-up sync is an ordinary request queued after it, trigger
  `{ while: 'changing the Sync PIN' }`. For the sync operation: `pullAccount` is today `syncAll({ while: 'adding an account' }, id)` and
  `pushAccount` is today `syncProfile(account, transport, false)` — the same cycle, differing only in scope, trigger
  and whether a failure is thrown. The last is a per-waiter property of the outcome (below), not of the request, so
  one request shape serves them all.
- **Credentials are prepared outside the gate.** Today `keys.unlock(account, raw, { interactive })` runs inside `syncProfile`, so a manual cycle would hold the gate across a PIN dialog, and every request behind it would wait for the person. So a request that may prompt (a manual one) first runs a *prepare* step **before** it is queued: read the vault (a read, no write), call `keys.unlock` interactively, and keep the key (the cache `VaultKeys` already has) together with a **fingerprint of the wraps** that key was prepared against. Inside the gate the cycle reads the vault **again**, calls `unlock` with `interactive: false`, and **re-checks** the fingerprint: if the wraps changed while the dialog was open (another machine or window re-keyed, or an escrow wrap was added), the cycle stops **with no write** and says *the vault changed while you were entering the PIN — run Sync Now again*; a gated cycle never prompts. A background request has no prepare step and a locked vault stays the quiet locked notice. Test: a PIN dialog left open while a background request is queued (it runs; the dialog does not hold the gate), and a vault re-keyed between the dialog and the gate (no write, the message above).
- **`request` never starts a second cycle.**
  - If `current` is empty, it becomes `current` and the driver starts.
  - Otherwise it goes through a pure `foldRequest(next, incoming)` in `syncIdle.ts`, which folds **only identical
    background requests** — the same scope, trigger `BACKGROUND`, operation `sync` — by adding its waiters to the entry
    already queued. Every other request is its own entry, even an identical one: two `syncNow('A')` run two cycles, each with
    its own result and toast (O2), a scoped *Sync Now* is never widened to all accounts, and a push is never labelled with
    another request's trigger. It returns a promise.
- **The driver is one `async` loop:**

  ```ts
  while (current) {
    // The await is the point: the cycle's transport reads and writes are FINISHED here. A throw is caught INSIDE
    // the loop and becomes the cycle's failure outcome, so no failure leaves the loop with waiters stranded.
    const outcome = await run(current).catch((error) => failureOutcome(current, error));
    try { resolve(current.waiters, outcome); }          // each waiter gets the outcome of ITS cycle
    finally { current = next.shift(); }                 // synchronous handoff to the next entry
  }
  ```

  The `await` is the whole point: without it the `finally` would run while the previous cycle's `writeVault` is
  still in flight, and the next cycle would overlap it. The handoff from one cycle to the next is
  **synchronous**, inside the same loop, so no call can observe "nothing
  running" between two cycles and start a parallel one. A request arriving while cycle 2 runs is queued
  behind the entries already waiting. Waiters are resolved in the `finally` of **their own** cycle, never dropped and
  never resolved early.
- **What a waiter receives:** `CycleOutcome = { ran: true, perAccount: Map<id, 'ok' | Error> } | { ran: false, stillRunning: true, settled: Promise<CycleOutcome> }`.
  `settled` resolves when that same cycle really ends.
  - `syncNow` returns according to the contract chosen in §4.1 (second question): at the ceiling, or only on `settled`. The text below that says both is to be read as the pair of options, not as one rule (fixes 2.2).
  - `pushAccount` awaits it and **throws** when its account's entry is an `Error`. This keeps its contract,
    *"reported rather than warned"* (`syncManager.ts:186-192`); the epic-3 ack must not follow a failed push.
- **What the ceiling covers.** `QUEUED_WAIT_MS` counts from the moment a request is **queued**. It does **not** cover the preparation of credentials (the bullet above), which runs before: the preparation's `readVault` and the interactive PIN prompt. Stated so:
  - **The preparation read has its own bound**, `PREPARE_READ_MS = QUEUED_WAIT_MS` (the same M3 placeholder, set by the same measurement). When it passes, the preparation ends with *the sync location did not answer*, **the request is never queued** (the gate is untouched), the person's click gets that message, and the abandoned read is left to finish or fail on its own — a read changes nothing, and *a wait only stops waiting* here too.
  - **The PIN prompt is not bounded.** It is a person's own time, not a hang; it holds nothing (the gate is not held across it, §5.1), and it ends when they answer or dismiss it.
  - So under option I a manual `await syncNow()` returns after at most `PREPARE_READ_MS` + the prompt + `QUEUED_WAIT_MS`, and the sentence "no caller hangs" below means *no caller waits on a transport beyond those two ceilings*; the prompt is the person.
  - Test: `readVault` hangs in preparation (fake clock to `PREPARE_READ_MS`): the click ends with the message, no request was queued, a background cycle still runs through the gate meanwhile, and the abandoned read finishing later changes nothing.
- **A bounded wait, not a bounded cycle**. A transport can hang today (an unreachable NAS share),
  and a caller that used to return at once must not now wait on it beyond the two ceilings above.
  - A waiter stops waiting after `QUEUED_WAIT_MS = 120_000` and receives `{ ran: false, stillRunning: true }`.
  - The cycle itself is **not** cancelled: *a wait only stops waiting*, and a cancelled write is worse than a slow one.
  - `pushAccount` treats `stillRunning` as a failure and throws (no ack).
  - `syncNow` says `Sync is still running — its result will appear when it ends`, and its verbose summary is still
    shown when the cycle does end.
  - **Work that needs the cycle's result waits for `settled`, never for the ceiling**. The person
    gets their answer at the ceiling, but `refreshReadiness()` after the sync (`keyCommands.ts:299`, `:366`) and
    `reportTeamRefusals()` (`accountCommands.ts:85`) run on `settled`, so they never read a state the cycle has not
    produced yet. A test pins it: a hung transport, a released ceiling, then the transport completes — the dependent
    call runs once, after completion, not before.
- **A verbose request that had to queue says so at once:** `Sync is already running — yours will follow it.` One
  information toast, only for `manual`, only when it actually queued.
- **Many debounce ticks during one cycle still fold into ONE rerun.** They are identical background requests (all accounts), so they fold; that is today's `rerunWanted` guarantee, kept. **The queue bound:** at most one background entry per scope (a set of accounts or `all`), plus one entry per outstanding manual, command or re-key request. A `{ while: '…' }` trigger is the label of its own request, not a key that folds, so it adds an entry only for the request that carries it. The second part is bounded by the callers alive at once, and each is released by its cycle or by `QUEUED_WAIT_MS`.
- **Complexity:** the fold, the failure outcome and the outcome mapping are pure functions in `syncIdle.ts` (the
  module of pure cycle decisions), each with unit tests; `request` and the loop stay under the ceiling.

### 5.2 The status bar tells the truth — `lockStatus.ts`, `statusBar.ts`, `extension.ts:476`

- **Draw the spinner that exists.** The manager reports `onCycleState(running: boolean)` (a settable field, as in
  5.1). `extension.ts` keeps the last value and passes it to `statusBar.render(…)` instead of `false`.
- **The quiet line (O3), with the lock state kept first**:

  | State | Text |
  |---|---|
  | locked | `$(lock) Vault locked` — **unchanged**, warning colour; the one state a person can act on |
  | open, no push recorded yet | `$(unlock) Vault open` — unchanged |
  | open, a push recorded | `$(unlock) Vault open · pushed 17:15` |
  | a cycle running | `$(sync~spin) CredsForDevs` — the existing state, finally drawn |

  It says **pushed**, not "synced", because it names an event, not a claim that the two sides are equal right now.
  The idle time never updates the line, so it does not become a clock.
- **Tooltip:** the full line, `Last pushed 2026-09-26 17:15:02 (UTC+03:00) by background sync.`, per account, at
  most five, then `and N more`.
- Wording stays in `lockStatus.ts` (no `vscode`, tested), for that module's own reason for existing.


## 6. What must be measured first

| # | Question | How | Why it matters |
|---|---|---|---|
| M1 | Does window B read window A's write of `syncReminder.lastPush.<id>` without a restart? (`PLAN_cross_window_write_coordination.md` already relies on it for the nodes) | Two windows of one profile, write in one, read in the other; on 1.93 (the `engines` floor) and current stable | The status-bar line may then say *pushed HH:MM* for a push another window made; otherwise it names this window |
| M2 | Does the 5-second debounce cycle really finish before a human reaches Sync Now? | Log timestamps (`log.info('sync', …)`) of save, debounce start/end and manual start, on the owner's NAS path | Confirms the reconstruction of the symptom on the real transport |
| M4 | Two windows of one profile, auto-sync on, both cycles overlapping at the NAS file (§4.2): does the window whose write was replaced push its change again on its next cycle, and after how long? | A fake transport that delays `writeVault` of one window, then the next cycle of both | Decides whether §4.2's non-goal can stay one; a loss that does not repair opens the cross-window plan |
| M3 | How long does a cycle against an unreachable NAS share take to fail, today? | Disconnect the share, time one `pushAccount` | Sets `QUEUED_WAIT_MS`. **120 s is the owner-confirmed placeholder** (2026-09-26): it stays unless M3 shows a normal failure takes longer |

## 7. Growth budget

- **Per-account keys left behind by an account's removal.** Nothing removes `syncReminder.lastOk.*`, `firstSeen`, `lastReminded` or `orgPolicy.lastOk.*` (`policyHeartbeatKey`, `corpPolicy.ts`) when an account is removed. The new key already goes through `stateKeys.lastPushKey` in the list `wipeAccountData` walks; add the four to it the same way (and `policyHeartbeatKey` from its own module, never by retyping the string). **Owner decision 2026-09-26: clear `orgPolicy.lastOk` in the same place.**
- **The queue** is `current` plus the bound of §5.1: one background entry per scope, and one entry per outstanding manual, command or re-key request. Waiters are bounded by the callers alive at once, and each is released by its cycle's `finally` or by `QUEUED_WAIT_MS`.

## 8. Build order

1. **RED — 2.1 and 2.2**: a transport whose `readVault` waits on a deferred; start `pullAccount()`, call `syncNow('A')` while it is blocked, release, then assert what holds under **either** answer of §4.1: two cycles ran, the second was verbose, only account A was in it, and a summary toast appeared. What `await syncNow()` does while the cycle is blocked depends on the owner's answer to the second question of §4.1, so there is one test per option and only the chosen one is written:
   - **Option I** — advance the fake clock to `QUEUED_WAIT_MS`: the promise resolves with `stillRunning` and the *Sync is still running* toast, `settled` is still pending, and a dependent call awaiting `settled` has not run; then release, and `settled` resolves with the finished outcome.
   - **Option II** — the promise is **still pending** while the transport is blocked, also past `QUEUED_WAIT_MS` (the *still running* toast appears on its own at the ceiling); it resolves only after the release, with the finished outcome.
2. **RED — 2.3**: an instrumented transport counts concurrent `readVault`/`writeVault` calls per account; start a background cycle, call `pushAccount(A)` while it is blocked; assert the maximum concurrency for A is 1.
3. **RED** — one test per requirement of §4.
4. `foldRequest` (identical background requests only), the failure outcome and the outcome mapping in `syncIdle.ts` + tests; the `request` / driver rework; `pushAccount` and the re-key through it.
5. `onCycleState` field; `lockStatus.ts` wording + `statusBar.test.ts`; `statusBar.render` gets the real `syncing` value.
6. The account-removal cleanup of §7.
7. **Scenario** through the repository's scenario harness (`research/PLAN_scenario_harness_catalogue.md`): save → debounce push → Sync Now; assert the summary names the push and the status-bar model shows `pushed HH:MM`. Catalogued in `research/module_tests.md`; any part the harness cannot drive is listed there as not covered.
8. Docs: `research/module_extension.md`, the help (five languages; RU/UK say «сейф»), `src_vs_code/CHANGELOG.md`.

**Break-it checks:** revert only the waiter resolution to the old early return and confirm the step-1 test of the chosen option goes red (option II: the promise is no longer pending; option I: the `stillRunning` outcome and `settled` are missing); route `pushAccount` back to `syncProfile` directly and confirm the step-2 concurrency assertion fails.

## 9. Test plan

| Guarantee | Test |
|---|---|
| A click during a cycle runs its own verbose cycle, keeps its account and shows its toast | `syncManager.test.ts` (step 1, both options) |
| What `await syncNow()` does while the transport is blocked: **option I** — resolves with `stillRunning` at `QUEUED_WAIT_MS`, `settled` resolves at the end; **option II** — stays pending until the cycle has settled. One test for the option the owner picks in §4.1, none for the other | `syncManager.test.ts` (step 1) |
| Credentials are prepared outside the gate: a PIN dialog left open does not hold it, and a vault that changed meanwhile fails the cycle closed without a write (§5.1) | `syncManager.test.ts` |
| `readVault` hangs in preparation: at `PREPARE_READ_MS` the click ends with *the sync location did not answer*, nothing is queued, the gate is free, a late read changes nothing (§5.1, *What the ceiling covers*) | `syncManager.test.ts` |
| A re-key whose PIN save failed: the account's cycles stop with the explaining message, the save is retried, and the first retry that succeeds lets them run (§5.1) | `syncManager.test.ts` |
| `pushAccount` never overlaps another cycle for its account; it still throws when its push failed or is still running | `syncManager.test.ts` (step 2) |
| A request arriving during cycle 2 runs in cycle 3, and every waiter resolves exactly once; five debounce ticks cause ONE rerun | `syncManager.test.ts` + `syncIdle.test.ts` (`foldRequest`) |
| A hung transport releases waiters after `QUEUED_WAIT_MS` (fake clock) and does not cancel the cycle; dependent work runs on `settled`, once | `syncManager.test.ts` |
| Only identical background requests fold; a scoped or manual request queues apart and keeps its scope and trigger; two manual requests for one account run two cycles | `syncIdle.test.ts` |
| The requirements of §4 (the stalled-transport one once the owner has answered §4.1) | `syncManager.test.ts` |
| Every §5.2 row; locked untouched | `statusBar.test.ts` |
| Removing an account removes its four other `syncReminder.*` keys and its `orgPolicy.lastOk` key | account-removal test |
| Save → background push → Sync Now, end to end | scenario (step 7) |

## 10. Not doing, and why

- **No toast after a background push.** The owner chose the quiet status-bar line (O3); a toast every five seconds of editing would be noise.
- **No change to the debounce interval.** Five seconds is not the defect; being invisible is.
- **No cycle timeout, until the owner answers §4.1.** What bounding the WAIT (§5.1) gives depends on the owner's choice of `syncNow`'s return there: under option I (recommended) the caller's `await` ends `QUEUED_WAIT_MS` after its request is queued, and the preparation before it has its own read bound (`PREPARE_READ_MS`), so a stalled share cannot hold a caller past those two; under option II only the notice is bounded, and the caller's `await` can last as long as a hung transport does. Cancelling a transport is option A of the open question, with its own failure modes.

## 11. Definition of Done

- [ ] Steps 1–3 were watched failing first; the summary reports each failure message and the pass; both break-it checks were run.
- [ ] `npm run typecheck` and `npm test` in `src_vs_code` are green; the scenario is catalogued in `module_tests.md`.
- [ ] M1–M4 measured and recorded here; `QUEUED_WAIT_MS` follows M3.
- [ ] `module_extension.md`, the help files and `CHANGELOG` updated.
- [ ] A `review_code` round of the `coai` gate ran on the branch; every finding resolved; the verdicts and how many reviewers answered are reported.
- [ ] `node .agents/conventions/tools/plan-lifecycle.mjs` and `pin-check.mjs` pass; this plan is promoted with its deviations when it ships.
