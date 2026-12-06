# PLAN — a manual Sync says what background sync already did

> Status: **IMPLEMENTED, 2026-12-05** (issue #160, branch `fix/sync-after-settings-change`): the owner's decision O1, the no-false-"in sync" rule, and the removal of the new key with its account.
> Open phases (the one-gate queue, the status-bar line, the other keys' cleanup, M1-M3): [PLAN_sync_one_gate_queue.md](../todo/PLAN_sync_one_gate_queue.md).
>
> Related docs: [module_extension.md](module_extension.md) (*What a manual Sync Now says when there is nothing to do*), [module_tests.md](module_tests.md),
> [PLAN_agent_consent_policy.md](PLAN_agent_consent_policy.md) (D3/D4: what is synced and what is machine-local),
> [PLAN_cross_window_write_coordination.md](PLAN_cross_window_write_coordination.md) (one `globalState` shared by every window of a profile).

## 1. The symptom (issue #160, owner, 2026-09-26)

An entry was open to agents. Edit → untick the switch → Save. The tree icon changed and the entry was no longer visible over MCP. **Sync Now** then answered:

> Sync finished: pulled changes for 0 profile(s), pushed the vault for 0 profile(s).

The owner's reading, and the reasonable one: *something changed, so something should have been synced.*

## 2. What the code does — verified, not assumed

**The change was recorded and it IS synced.** This was never a data-loss bug.

| Step | Where | What happens |
|---|---|---|
| The ladder is vault data | `mcpAccess.ts`; D3 of `PLAN_agent_consent_policy.md` | `details.mcp` lives on the `TreeNode`, which is `ProfileSnapshot.nodes`, inside the encrypted vault. Only the consent *stamp* is machine-local (D4). |
| Save writes and stamps it | `entityEditCommands.ts` `writeEdit` → `StorageManager.updateNodeFields` → `stampVector`, `saveNodes` → `touch` | Every patched node gets a fresh version-vector component and `updatedAt`; the mutation counter behind `changeToken` moves. |
| The merge sees it | `syncMerge.ts` `fingerprint` | It serialises the whole node, `details.mcp` included; no field is special-cased. |
| A background sync pushes it, silently | `extension.ts` `mutated` → `sync.notifyChange()`, `DEBOUNCE_MS = 5_000` | With `credSshManager.autoSync` on, every save arms a 5-second timer that runs a full, non-verbose cycle: it pushes, with no toast. |
| The manual click finds nothing left | `syncIdle.ts`, the summary | Both sides are equal, the cycle pushes nothing, and the old summary printed two zeros. |

The owner's machine has `"credSshManager.autoSync": true` (read 2026-09-26): Save → about 5 s later a silent push → Sync Now → a correct "nothing to do", worded as if nothing had happened.

## 3. Owner decision

**O1.** A manual Sync that finds nothing to do says what already happened: what the last recorded push of this vault was, how long ago, and by which kind of trigger.

## 4. What was built

- **`syncSummary.ts`** (pure, no `vscode`): `syncSummary` builds the end-of-cycle sentence. Work done keeps the old sentence, which names its units. Nothing to do says `Already in sync — nothing to pull or push.` and, with a push on record, `The last push recorded for this vault was 2026-09-26 17:15:02 (UTC+03:00), 40 s ago, by background sync.` ("recorded": the record is shared by every window, and a push whose record could not be saved is not in it) For several profiles it names the count checked and whose vault the push was. The time is told in the offset **at the push**, not at the click: the record keeps it (`offsetMinutes`), and an older record falls back to `SyncClock.offsetMinutesAt`.
- **A manual failure is always shown.** A manual Sync Now shows a failure even when background sync already warned about it (the dedupe is for the timer).
- **No false "in sync".** A cycle that failed, or stopped before comparing the two sides (locked, tampered, an unreadable local tree, no sync location), is never reported as in sync: all failing prints nothing beyond their own messages; some failing prints `Sync finished with errors: …`.
- **The record**: one object per account, `syncReminder.lastPush.<accountId>` in `globalState`, shared by every window of the profile. `pushLogOver` (`syncReminder.ts`) stores and validates it; the manager takes it as its eighth constructor argument and writes it after the writes of the sync cycle, `pushAccount` and the Set Sync PIN re-key (`notePush`) — **not after every write of a vault**: adding a security key (`securityKeyAdd.ts`), removing one or writing recovery codes (`commands/keyCommands.ts`) and the *Backup to NAS* command call `writeVault` without it, so "the last push recorded" means the last of those three, never a claim about the last time the file changed. A store that refuses the write is logged and the push still counts. The write runs inside the storage's write queue, only while the account is still listed, so a push that ends after the account's removal leaves nothing behind; a stored value that `wallTime` cannot print reads as no record; only the later record is kept, and when the newest push could not be recorded the sentence leaves the clause out rather than name an older push. "Later" is the order this window's pushes ended in (a counter in `PushNotes`, taken before the queue), never the clock: a clock set back cannot make a newer push lose. Between windows the last record written is the one kept; the hiding of the clause is this window's own and the other windows still show the shared record.
- **Explicit triggers** at each entry point, never inferred from `verbose`: the click (`manual`), the timers, the startup pull and the rerun (`background`), and `pullAccount`, `pushAccount`, `setPin` (`while adding an account`, `removing a project folder`, `changing the Sync PIN`).
- **The clock is injected** (`SyncManager.clock`), so a test pins the instant and the zone.
- **Growth.** One key of about 60 bytes per account, overwritten in place; `stateKeys.lastPushKey` is the one spelling of it, shared by the writer and by `wipeAccountData`, so removing an account removes its record.

## 5. Tests

| Guarantee | Test |
|---|---|
| The reported symptom end to end: an mcp-only change is pushed by a cycle that is not the click, and the next Sync Now names that push | `syncSaysWhatHappened.test.ts` (red first: `pulled changes for 0 profile(s), pushed the vault for 0 profile(s)` where `Already in sync` was expected) |
| An mcp-only difference is a change the vault must receive | `syncMerge.test.ts` |
| Every row of the sentence, the age units, clock skew, the offset across a clock change, the injected clock, a refused record | `syncSummary.test.ts` |
| A failed or locked vault is never "in sync" | `syncSaysWhatHappened.test.ts`, `syncManager.test.ts` |
| A clock set back, a second window and a restart | `syncSummary.test.ts` |
| A manual run repeats the tamper warning on both roads | `syncSaysWhatHappened.test.ts` (red first: 1 message where 2 were expected) |
| Removing an account removes its record and no other account's | `lastPushRemoval.test.ts` (red first) |
| The extension hands the manager its push log | `syncSaysWhatHappened.test.ts` |

## 6. Not doing, and why

- **No toast after a background push.** A toast every five seconds of editing would be noise; the quiet line is in the open plan.
- **No change to what is synced.** D3/D4 of the consent-policy plan stand: the ladder syncs, the consent stamp does not.
- **No change to the debounce interval.** Five seconds is not the defect; being invisible is.

## 7. Deviations

- Of the plan as first written (2026-09-26), only O1, the false-"in sync" rule and the removal of the new key were built here. The one-gate queue, the status-bar line, the removal of the other four `syncReminder.*`/`orgPolicy.lastOk` keys and the measurements M1-M3 moved to [PLAN_sync_one_gate_queue.md](../todo/PLAN_sync_one_gate_queue.md).
- The sentence names no window: a push made by another window of the same profile reads the same as one made here, because the record lives in the shared `globalState`; the "in this window" fallback was not built, and M1 (the cross-window read) is not measured.
- A locked-vault test of `syncManager.test.ts` passed only because the old "finished" line stood in for the locked notice; it now checks the notice itself.
