# PLAN — a deleted or replaced key leaves the SSH agent

> Status: **IMPLEMENTED, 2026-12-05** (deviations at the end). Scope: the extension's SSH agent manager and wiring
> (`sshAgentManager.ts`, `sshAgentWiring.ts`), one event in `storageManager.ts`, their tests, the docs. Issue
> [#257](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/257), defect D4 of
> [PLAN_ssh_allow_longer_windows.md](PLAN_ssh_allow_longer_windows.md) §3 (deferred there by the owner, 2026-10-20).

## Symptom

Delete a key entry, or paste another private key into it, and the agent keeps signing with the OLD key from memory until
*Remove from SSH Agent* or a window reload. The old key is gone from the vault and still opens servers; its allow window
(up to 12 hours since #197) is still open on the entry.

Only two places tell the agent anything: `addKeyToAgent` calls `sshAgent.load` (`commands/agentCommands.ts:673`, then sets
`sshAgent: true`, `:678`) and `removeKeyFromAgent` calls `sshAgent.unload` (`:699`, clears the flag, `:700`). `loadMarked`
(`sshAgentManager.ts:390`) runs once, at startup (`sshAgentWiring.ts:99`). Its doc comment says "and after a sync"; no call does.

## Every road, checked

Method: grep for every writer of the private-key slot and of the tree (`setPrivateKey`, `deletePrivateKey`,
`deleteNodeRecursive`, `moveToTrash`, `importBundle`, `applySnapshot`, `removeAccount`, `updateNodeFields`), then followed
each caller to the person or the door that starts it. None of them reaches the agent.

| Road | Where | Today |
|---|---|---|
| Delete one entry, bulk delete, folder with children, *Empty Trash* | `treeMutationCommands.ts:140`, `:410` → `storageManager.ts:622` | node, tombstone and secrets gone; key still served |
| Burn after use, entry lifetime, ephemeral sweep, *Burn now* | `burnOnUse.ts:58`, `ephemeralSweeper.ts:204`, `burnNowCommand.ts:15` → `:622` | same |
| Move to Trash (the default answer of *Delete*) | `treeMutationCommands.ts:413`, the agent's own delete `mcpHooks.ts:307`, `mcpFolderHooks.ts:44`, `extension.ts:545` → `storageManager.ts:545` | a move; the secret stays. `trash.ts:42` says a trashed entry that still answers is "the defect the trash exists to avoid" — a served key answers |
| Restore from Trash | `storageManager.ts:567` | back in the tree, still marked `sshAgent` |
| Edit the key, or clear it | `entryWriter.ts:212`, `:259`, `applyFormSecrets.ts:75`, `:107` → `:731`, `:735` | old bytes served |
| Same slot, other writers: share update, import, rotation, PIN protect or unprotect | `shareImport.ts:356`, `importCommands.ts:242`, `:267`, `rotationStore.ts:211`, `entityPin.ts:129`, `:191` → `:731` | old bytes served |
| Sync pull (deletes the entry, or brings another key, or only other fields) | `syncManager.ts:571` → `applySnapshot` → `applyBundle` `:936` | writes secrets and tree directly, not through `setPrivateKey` |
| Restore a backup, import a bundle | `backupManager.ts:339` → `importBundle` `:932` → `applyBundle` | same |
| Remove an account (sign out) | `commands/accountCommands.ts:400` → `storageManager.ts:313`, `:344` | every secret of the account wiped; keys still served |
| Another VS Code window of the profile deletes or changes the key | `SecretStorage` change event, listened to at `storageManager.ts:131` and used only for a counter | this window's agent never hears |
| A load racing a delete | `load` reads the key (`:235`), awaits, then `serve` (`:254`) with no re-check | a key of an entry deleted during the read is served |
| Startup `loadMarked` | `wants` (`:374`) does not look at the Trash | an entry that another machine trashed with the flag on is served again at the next start |
| Vault lock, corporate deactivation | `sshAgentWiring.ts:47-52` (`connectAgentToLock`) | already decided: windows end, keys stay loaded (E2.1); not a road of this plan |

A rename, a note, a move to another folder and the flag itself change the node but not the key; they must not unload.

## Design

**One road in.** There is no storage event today (grep for `onDid*`, `EventEmitter` in `storageManager.ts`: only the
`SecretStorage` listener). Every LOCAL write of a profile already ends in one function, `touch(accountId)`
(`storageManager.ts:239`): `saveNodes` `:1005` (delete, trash, restore, edit of the node), `putSecret` `:363` and
`dropSecret` `:354` (the private-key slot), `removeAccount` `:315`. Not patching nine commands: `touch` gets a listener
set and emits `{ accountId, entityId?, whole? }`. `setPrivateKey` and `deletePrivateKey` pass their `entityId`;
`applyBundle` stores only the values that differ and emits `{ entityId }` for each private-key slot it wrote or dropped, right
after doing so, and ends with a tree event in a `finally` (review S1/S3); `wipeAccountData` emits `whole`; the `SecretStorage`
listener emits the same for every keychain write (this window's own included). The set is plain TypeScript, no `vscode` (rule 3
of `PROJECT.md`); a throwing listener is caught and cannot fail the write, stops no other listener, and its failure goes to the
reporter it subscribed with.

**The agent subscribes once**, in `sshAgentWiring.ts` (`connectAgentToStorage`, next to `connectAgentToLock`; a deleted
subscription must be a red test, as that file's header says). `SshAgentManager.reconcile(accountId, scope)` runs
for each loaded key of that account (the account id guards two accounts with one entity id):

1. **Synchronous part, before any `await`:** the node is absent, or `isInTrash` (`trash.ts:47`) → `unload`. If it
   was trashed, also clear the flag (`updateDetailsFields(sshAgent: undefined)`, the same as *Remove from SSH Agent*).
   Because `touch` runs right after the tree write and before `forgetEntitySecrets`, a delete unloads the key before
   its secret is removed.
2. **Only when the key slot may have changed** (the event names this entity, `whole`, or a foreign secret event for its
   slot) — **the key is first RETIRED, synchronously** (F0): revoked, out of the served list, the agent left running. A
   request that arrives while the stored key is read is answered by no key. Then one read through the SAME
   `automaticOpenerFor` that `load` uses (never a prompt), by `load` itself:
   - a parsable key, **whatever its fingerprint** → a **new generation, which inherits no window** (the plan first carried the
     windows back for an identical fingerprint; the reviews showed a lock or *Ask for Every Use Again* in the gap could be
     undone by it, so nothing is carried — see Decisions); one notice when the key differs or a window ended;
   - absent, unparsable, sealed by an entry PIN, or the read throws or does not answer within `READ_TIMEOUT_MS` (F3: a value
     that cannot be verified is not served) → the key stays out (and is unloaded, so a late answer is refused), the flag is
     cleared, the reason is logged, one notice.

   Each key has its own chain, so a slow key holds no other; a task that rejects is logged and the chain goes on (F3). The
   chain runs in the async context the reconciler was made in, outside every writer's lease. A newer event while a key waits
   is not lost: it moves that slot's stamp and the read is taken again (up to 3 times). *Remove from SSH Agent* in the gap
   drops the waiting re-read and moves the stamp, so the removal is not undone.
3. **`load` re-checks before `serve`**, in the same turn (no `await` between): the entry is present and outside the Trash,
   and the key's stamp (`slotStamps.ts`: writes of THIS slot, whole-profile changes, unloads) is what it was before the read
   began (F1: a key read before an edit is never served; writes to other keys do not count), and the manager is not disposed.
   A **signature** asks the same of the entry before it is answered (S3: a Trash move another window made, with no event).
   `loadMarked` skips the Trash.
4. **Another window's tree write (F2).** The memento has no change event, so a Trash move made in another VS Code window
   reaches no agent. Checked: the only cross-window tree detection is `changeToken` (`storageManager.ts:227`), which the sync
   poll calls and which `touch`es on a foreign write — so the event, and this plan, hear it at the next poll, or at the latest when
   a signature is asked of the key (S3). No new channel
   is built here; it is the same one #270 asks for. At the next start `wants` skips the Trash.

**Edit: reload, not unload.** Reasons. Security: the reload is a new generation, so no window of the old key carries over,
and the old object is revoked first, so the old bytes sign nothing after the write lands — the same outcome as an unload.
UX: `ssh` and `git` keep working after a person fixes a key they had loaded; an unload would break the next `git push`
with no hint. Unloading is kept for every case the new key cannot be served without asking (PIN, unparsable, cleared).
A rename or a note does not touch the slot, so it never reads the key (test U10).

**The flag stays consistent**: `sshAgent: true` means "serve this key now"; it is cleared exactly when the manager
unloads an entry that still exists. A deleted node takes its flag with it. Restore from Trash re-serves nothing (the
person clicks *Add to SSH Agent* again); the alternative is the first open question.

## What must stay true

- **Fail closed:** a deleted, trashed or replaced key cannot sign after the write that removed it. The unload (step 1) and
  the retirement (step 2) are synchronous with the write, so no request in the read's gap is signed by the old key. A key
  read in flight is dropped if the entry vanished or its slot was written meanwhile (step 3).
- **No window crosses to a new generation, whatever its fingerprint.** A window was a person's answer about the key that
  was there; a lock or *Ask for Every Use Again* during the read cannot be undone by it.
- **No secret read added by an unrelated edit.** The event carries ids only. The only secret reads are the re-read's, by the
  same opener as `load`, for a loaded key whose own slot changed. (The apply compares a value with the keychain's before it
  stores it; that read is the vault's own, and it runs only in the apply.)
- **A sync that changes only other entries keeps every key and its window** (U10, S1): the apply stores only values that
  differ, so an unchanged key — a PIN-protected one included — is never retired.
- **No flag write from a foreign window's event on a deleted node**; no loop: the flag write emits a tree event, and
  that finds the key already unloaded.
- Nothing grows without a key to hold it: one listener set, one chain per key at work (dropped when it ends), counters per slot,
  no stored state. No new persisted field.

## Build order

1. Red tests (below), each watched failing for the stated reason (a mutation of the code under test where the code is written
   before its test, named in the pull request).
2. `profileChanges.ts` (new, `vscode`-free) and `storageManager.ts`: the listener set, `onDidChangeProfile`,
   `touch(accountId, scope?)`, `setPrivateKey`/`deletePrivateKey` name their entry, `applyBundle` names each slot it wrote
   (`storeSecretMaps`, `dropAbsentKinds`) and ends with a tree event, the `SecretStorage` listener forwards a keychain key.
   The file is held by the size ratchet at 1002 lines: `quarantine` moved to `idQuarantine.ts` to pay for the new lines.
3. `sshAgentReconcile.ts` (new, `vscode`-free): `KeyReconciler`, `servable`, `markedButUnloaded`; `slotStamps.ts` (new):
   `SlotStamps`; `sshAgentManager.ts` (under its 800-line limit): `retire`, `stopWhenEmpty`, `loadedOf`, `noteChange`, the
   check in `load` and in `confirm`; `signingFor` moves to `sshAgentKeys.ts`, the notices to `sshAgentTexts.ts`.
4. `sshAgentWiring.ts`: `connectAgentToStorage`, pushed to `context.subscriptions`.
5. Docs, then the sweep: every module that builds a private-key slot's keychain key is on a pinned list (a test).

## Tests

`src/test/sshAgentUnloadsChanged.test.ts` (and its siblings below), a real `StorageManager` over the fakes of
`twoWindowsWorld.ts` and the real manager, through `wireSshAgent` (`unloadRig.ts`, typed from the wiring's own dependency
type). "Signs nothing" = the key object captured before the event returns `undefined` from `sign`. The rig's keychain tells
this window of its OWN writes too, as VS Code does.

| Test | Asserts |
|---|---|
| U1 delete | `deleteNodeRecursive` of a loaded key: `isLoaded` false, the captured object signs nothing, the agent stops when it was the last |
| U2 folder with children, bulk | only the loaded keys under the folder go; a loaded sibling stays |
| U3 trash | `moveToTrash` unloads and clears the flag; `restoreFromTrash` re-serves nothing; `loadMarked` skips a trashed marked entry |
| U4 edit, other key | a new fingerprint is served as a new object; a window opened on the old key is gone (`windowsFor` empty); the old object signs nothing; one notice |
| U5 edit, same key | the old object is revoked, the new one signs with NO window, and the person is told the window ended; U5b: with no window open, nothing is said |
| U6 clear the key | unloaded, flag cleared, one notice |
| U7 unparsable replacement | unloaded, flag cleared, the log names the reason and holds no key text |
| U8 PIN-sealed replacement | unloaded with the PIN sentence, no dialog |
| U9 unrelated edits | rename, a field, a move to a folder, the mark: the very same object, window kept, the keychain read count unchanged |
| U10 sync pull | an apply that changes only another entry keeps the key and its window; one that swaps the key replaces it with no window; one that drops the entry unloads |
| S1 sync keeps keys | an apply that did not change a key — a PIN-protected one — leaves the very object served, with its window and mark, and names only the slot it wrote; one that drops a key from an entry that stays unloads it |
| U11 restore | `importBundle` of a bundle without the entry unloads |
| U12 account removal | keys of that account go; another account's key stays |
| U13 other window | the keychain event for the slot after a delete: unloaded; for another entry's slot: nothing |
| U14 load racing delete | the entry is deleted while `load` awaits the read: nothing is served |
| F0 the gap | while the stored key is read (held), the old object signs nothing, the agent offers no key, a request is refused with no prompt; the replacement is served after |
| F1 load racing edit | `load` read A, the slot became B: A is not served, the refusal says `changed` |
| F2 other window | a Trash move in another window is not heard at once (the known gap, pinned), is heard at the next `changeToken` poll, and `loadMarked` never serves it |
| F3 a read that throws | that key goes, the mark is cleared, the log says it could not be verified, and a later event still replaces another key |
| F3b a task that rejects | the rejection is logged, the key had already gone, the next task runs |
| U15 listener fault | a throwing listener registered BEFORE the agent's fails neither the write nor the unload, and its fault is reported; `profileChanges.test.ts`: a reporter that fails is handed to the host and fails nothing |
| U16 wiring | disposing the link from `wireSshAgent` leaves the key served (the guard that the link is what unloads) |
| U17 scopes | the slot write names its entry, an apply names each slot it wrote and never `whole`, a tree write names nothing, a foreign keychain write names its key |
| U18 undecidable | when the decision throws, the account's keys go |
| M1 / M1b lock in the gap | a lock during the re-read leaves no window; a window opened on the old key never reaches the new one, the same fingerprint or not; the next signature asks |
| M2 Remove in the gap | *Remove from SSH Agent* while the new value is read stands: not served afterwards, nothing said |
| S2 / S2b per-slot stamp | three writes to OTHER keys during a slow read do not drop the key; a write of the SAME slot still does |
| C1-C5 (`sshAgentReconcileChains`, over fakes) | a slow key does not hold another; a read that never answers ends at the bound (log, one notice, mark cleared, key unloaded); a read stale again and again is read exactly `READS` times; stale once then fresh is served; the mark-clearing write runs outside the writer's async context |
| S3a-d | an apply announces a slot while the tree is still old and ends with a tree event; one that fails still ends; a resumed removal unloads with no keychain event; a signature after another window's Trash move is refused with no prompt |
| N1 / N2 notices | an account's removal and a folder deleted with several keys say it once; one entry deleted says nothing |
| S6 | a Trash move another window makes while the prompt is OPEN: the answer given after it signs nothing and opens no window (the vault is checked again right before the signature) |
| C2b | an OLD read that times out leaves alone a key removed and added again meanwhile: nothing unloaded, nothing said |
| C7 | a keychain change that is not a served key's private-key slot (a password, another kind, an unserved entry) walks no key (counted by the lookups), while a served key's slot, a tree change and a whole-profile change still do |
| C8 | the notice for a key let go names the next step that fits: *Fix the key* for a value that cannot be used, *Try Add to SSH Agent again* for a read that could not be checked |
| S2c | a read of an UNUSABLE value whose slot was replaced by a valid key meanwhile is stale too: its refusal says `changed`, and the key now there is served |
| M3 | the mark cleared for a Trash move waits behind the key's read and never clears a mark the person gave again (Restore, then Add to SSH Agent) meanwhile |
| C9 | a keychain word is placed by its name: a word that is no key slot asks nothing, a key slot asks the index once and walks no key |
| P1 / P2 (`secretMapsStore.test.ts`) | an apply of N password slots reads nothing from the keychain and stores every one; a private-key slot is still compared (unchanged: not written, not told; changed or new: both) |
| M3 / M3b | after Trash and Restore the deferred mark clear runs unless a key is served from the entry by then: with no Add the mark goes and `loadMarked` serves nothing; with Add (served again) the new mark is kept |
| C10 | a write naming one key's slot looks only at that key's waiting entry; a tree event keeps the broad look |
| P3, P5-P7 (`secretMapsStore.test.ts`), S1c | an apply over 25 entries reads none of their exact private-key slots, deletes every one and tells every one; each is told after its delete completed (P5), so a read begun before it ends stale (P6), also one of a key another window stored after the apply began (P7); a served key the apply drops is still unloaded |
| U19 | an event that cannot be decided also ends the keys waiting to be read again: a read already under way serves nothing |
| E1-E3 (`sshAgentSingleEvent.test.ts`) | with ONE event or none: Remove from SSH Agent during an Add's read, another window storing key B during a load of key A, and a Trash move during a load each leave the key unserved |
| D1 / S5 | a read that answers after dispose serves nothing; a signature held at its prompt while the key is replaced is refused when answered and opens no window on the new key |
| `sshAgentSlotRoads` | every non-test source, subdirectories included, read as a syntax tree, that builds a private-key slot's key or calls the storage's slot writers is listed site by site, by identity (function and printed call), with its file's reason, so a new site or a sanctioned call replaced by another turns it red (companion tests), and no listed site is stale; companions for a multi-line call, a subdirectory call, a comment, a string and an `https://` string before a call (amended after the CodeRabbit review; the first version pinned counts) |
| S1f (coai, after the review) | another window writes a key in the clear and protects its entry: the key served from the slot word is let go at this window's next tree event |
| E4, S1d, S1e, S3e, D2, C2c, C11 (CodeRabbit review) | a Remove while the socket opens; an apply that writes a plaintext key and sets the PIN; an unchanged key keeps its window; a failed apply still re-reads at its end; the window closing clears no mark; a superseded timeout revokes nothing; a stopped reconciler acts on nothing — see Deviations |

`ssh-agent-itest.cjs` gets one leg only if the build finds a real-socket difference: a real `ssh-keygen -Y sign` after a
delete must be refused. The unit tests pin the object that would sign; the leg observes the socket (a delegated
control is a request until observed — `one-road-in`).

## Docs

- `research/module_extension.md`, the SSH agent table (§ *The SSH agent*, ~line 6297): a row *A deleted or replaced key leaves the agent*,
  with the road list, the edit rule (reload, new generation, no window) and the limit that the heap keeps the old key until
  GC (the manager's own memory-limit comment).
- `src_vs_code/CHANGELOG.md` `[Unreleased]` → *Fixed*: one entry (#257).
- Help: the `ssh-agent` article names no removal today, but a person now sees keys disappear. One sentence is added to
  its `setup` in `helpEn/De/Es/Ru/Uk.ts` (English first, button names stay English, `PROJECT.md` rule 7):
  deleting or trashing a key entry removes it from the agent; saving a key into it serves it afresh with no old window.
- `research/README.md`: the mention when the plan is promoted.

## Delivery

One pull request, `fix(extension): …`; after the merge, release-please opens the next extension release (patch); the
release is cut from that and verified (`task-lifecycle` §3). The plan moves to `research/` in the same pull request with
`IMPLEMENTED`, its deviations, the README row removed from `todo/README.md` and added to `research/README.md`;
`node .agents/conventions/tools/plan-lifecycle.mjs` clean.

## Out of scope

- Keys staying loaded across a vault lock or a corporate deactivation (decided in #197 E2.1).
- A cross-window broadcast of locks (#270) and forwarded-agent requests (#271).
- Calling `loadMarked` after a sync (a key marked on another machine is served at the next start); the doc comment that
  says otherwise is corrected here, the behaviour is not changed.
- Zeroing the old key in the heap (a `KeyObject` cannot be zeroed; stated in `signing`).
- **Known limit:** the slot-stamp map keeps one short name and a counter per distinct entry touched in the window's lifetime;
  releasing them needs reference counting inside stale-read detection, judged riskier than the memory (coai round 6, rejected).
- **Known limit:** the per-event walk is over the keys loaded in the agent (a handful in practice), not over the vault's
  entries; a second index for it was judged more risk than gain on a fail-closed path (coai round 5, rejected).
- **Known limit (CodeRabbit review):** if another VS Code window trashes the entry and restores it before this window's
  next sync poll, this window sees only a tree change: the key was not changed, so it is not read again and stays served
  with its allow window, which can then last until it ends, the vault locks or the agent restarts. "A signature in this
  period is refused" holds only while the entry is in the Trash. A cross-window channel (#270) would close it.
- **Known limit (coai, after the CodeRabbit round):** the apply's `begins`/`ended` brackets are this window's own. When
  ANOTHER window's apply writes a key in the clear into a served entry and puts that entry under its PIN, this window hears
  the slot first and reads it with the tree it still has, so the new key may be served, from plaintext already in the
  keychain, until this window's tree catches up (its next sync poll or another tree event); that tree event then finds the
  entry under a PIN the key was not loaded under, and the key is let go for its PIN.
- **Follow-up (coai round 7, rejected for now):** no status is shown while a served key's replacement is being read. A
  keychain read answers in milliseconds; `READ_TIMEOUT_MS` is only the ceiling for one that hangs, and that case is
  logged and told by the notice. Revisit if a slow keychain is ever reported.

## Decisions (the open questions, settled at the plan gate)

1. **Trash** unloads and clears the mark (the same as *Remove*); *Restore* re-serves nothing.
2. ~~Same fingerprint keeps the window~~ **Reversed on the lead's decision after the code gate and the security review
   (2026-12-05): a replaced key ALWAYS starts as a new generation with no window, the same fingerprint included.** Carrying a
   window back could undo a lock or *Ask for Every Use Again* made during the re-read, and let one person's answer about the
   old bytes cover bytes they never saw.
3. **Notices:** the log always; a message only on replace and on "could not serve"; none for a delete or a Trash move the
   person made. Whether `SecretStorage.onDidChange` fires in the writing window is probed in the build: the design needs it
   only for a keychain write another window made.

## Changes

- 2026-12-05: the plan gate (coai, `proceed`, four findings, all accepted) added F0 (retire synchronously before the re-read),
  F1 (a slot counter checked in `load` before `serve`), F2 (another window's Trash move: no new channel, heard at the next
  `changeToken` poll, never served at start) and F3 (catch per key and per task) to the design and the tests.
- 2026-12-05: the independent security review: a decision fault ends the waiting keys too (U19); three guards get
  single-event tests (E1-E3); S6 and the start-up sweep tests assert what can fail (Deviations).
- 2026-12-05: the sixth code round (coai, four findings: three accepted, one rejected and stated as a known limit): every
  completed private-key slot deletion is told with no read first (P7); the module doc and the help (five languages) say what
  the agent really does; the slot-stamp map's retained names are a known limit.
- 2026-12-05: the fifth code round (coai, three findings: two accepted, one rejected and stated as a known limit): every
  private-key slot deletion is told after it completes (P5, P6); P3 asserts on exact slot names.
- 2026-12-05: the fourth code round (coai, `proceed`, four findings, all accepted): the module doc says what an apply
  compares; the deferred mark clear no longer needs the entry to be in the Trash (M3b); a slot write re-reads only the key it
  names and a queued re-read is not queued twice (C10); an apply reads a dropped private-key slot only when a listener holds a
  copy of it (P3, P4, S1c).
- 2026-12-05: the third code round (coai, `proceed`, five findings, all accepted): C8 and the slot-count guard watched red
  (Deviations); a stale refusal of an unusable value is read again (S2c); a mark is cleared only while its removal still owns
  the entry (M3); a keychain word is placed by name and the slot index (C9); an apply compares only private-key slots (P1, P2).
- 2026-12-05: the second code round (coai, `proceed`, seven findings, all accepted): the vault is checked again right before a
  signature is produced (S6); a timed-out old read unloads only a key it still owns (C2b); a keychain change that is no served
  key's slot walks no key (C7); the removal notice names the next step that fits the failure (C8); the slot-roads list pins the
  number of sites per file; the reconciler fixtures carry no casts; `module_tests.md` names each flow.
- 2026-12-05: the code gate (coai, `proceed`, nine findings, all accepted) and the security review (two MUST) changed the
  build: no window carry-over (M1, coai 4-5); *Remove* in the gap is not undone (M2, coai 6); a stamp per slot instead of a
  global counter (S2, coai 8); one chain per key with a read bound (coai 7); the apply stores only changed values and names each
  slot (S1); emits right after the slot write and in a `finally`, a resumed removal and a signature check the vault (S3); the
  chain runs outside the writer's lease (S4); listener failures are reported (coai 1); the slot scan and fixtures see every road
  (coai 0, 2, 3).

## Definition of Done

- [x] The tests above written and watched red (see Deviations), then green; `npm test`, `npm run typecheck`, lint and the size
      ratchet clean.
- [x] The sweep: every module that names `privateKeySecretKey(` is on a pinned list (`sshAgentSlotRoads.test.ts`).
- [x] Docs in all four places, help in five languages.
- [ ] coai gate: `review_plan` reached `proceed` before the code (done); `review_code` runs on the finished branch (the lead's).
- [x] Plan promoted with its deviations; `plan-lifecycle` clean. The release is cut by release-please after the merge.

## Deviations

- **Red first, by mutation.** The reconciler was written before its tests, so the red runs are the code under test mutated back:
  with the storage link made a no-op, U1-U13 and F0-F3 failed (`true !== false` on `isLoaded`); F0 with `retire` left out failed
  *the old key signs nothing during the read: true !== false*; F1 with the slot check off failed *Expected values to be strictly
  equal: true !== false* (A was served); F3 with the per-key catch off failed on the cleared mark and the log.
- **Tests renamed and merged**: U14 "doors" is covered through the storage they share (U1, U3); U19 "loop" has no test of its
  own (the Trash letting-go logs once and the chain ends, seen in F3b); U13's "foreign write" is U13; F2 and F3b are new.
- **The write that changes a slot retires the key on EVERY slot write, also an identical one** (F0), so a save of the same key
  costs a brief gap with no key served, one read, and the loss of its allow window (the next signature asks).
- **A sync, restore or import no longer retires every served key** (this was the first build's deviation, and it evicted
  PIN-protected keys on every sync): the apply names only the slots it really wrote. `whole` remains for a removal finished
  by a later sweep.
- **Red first was by mutation for most of the first build, and one of those reds was weak**: F3's mutation (per-key catch off)
  also failed on the chain's own catch, so it did not isolate the per-key catch. In the review round each behaviour fix has a
  test that failed before it or under its named mutation: U5/M1/M1b/M2 failed on the carry-over; S2 under the old global
  counter (*written while its key was being read*); C1, C2, C5 and S3d failed before the code; S3a-c under the three emits
  removed; U15 and `profileChanges.test.ts` with the report removed; N1/N2 with the notice removed; D1 before the disposed
  guard; C3 with `READS + 1`. **S5's held-prompt test and C4 passed on first run**: they guard existing #197 behaviour and the
  new loop, and were not red-first.
- **Notices are said once per event, by one rule of the plan's own:** an account's removal, and several entries going in one
  event; one entry deleted or trashed by the person stays silent (the open-question decision stands).
- **The agent fixture** (`agentStorage`) returns an entry only for the nodes a test lists, or, when it lists none, for each key
  it gives; an id it never mentioned is not in the vault.
- **`wireSshAgent`'s `envCollection`** is typed as the three members the agent uses, so the rig passes no cast.
- **Not probed:** whether `SecretStorage.onDidChange` fires in the writing window (needs a real VS Code). The design does not
  depend on it: the rig now fires it for own writes and the slot stamps count both words of one write as the same slot.
- **Bounded concurrency:** one chain per key at work, so the number of simultaneous re-reads is the number of keys being
  replaced at once; no pool was added.
- **No `ssh-agent-itest.cjs` leg**: the unit tests hold the very object the socket server serves (`keys()` is the manager's own
  list), so a real `ssh-keygen -Y sign` would observe nothing more.
- **Second code round, red first.** S6 failed on the unchanged code (*the key was in the Trash when the answer came: true !==
  false*) before the second check was added; C2b failed with *the old read does not unload what it does not own: [ 'k' ]*
  before the ownership check; C7 failed with *a password slot: 1 !== 0* before the filter. C8 and the pinned slot counts were
  written with their code in one step, then watched red in the third round by reverting what each depends on, in the working
  tree and restored afterwards. C8, with the unusable-value path told as "unchecked": *The input did not match the regular
  expression /cannot be used/. Input: "k" is no longer served by the SSH agent: its key changed and the new value could not be
  checked … Try Add to SSH Agent again.*; with the timeout path told as "unusable": *The input did not match the regular
  expression /could not be checked/. Input: … cannot be used without asking … Fix the key, then use Add to SSH Agent.* The
  pinned counts, with a second `.setPrivateKey(` added to `shareImport.ts` (a file already on the list): *a module reaches a
  private-key slot by a site nobody sanctioned … shareImport.ts (found 2, listed 1)*, and the companion failed with it. All
  three were green again after the restore.
- **The second signature check is one more `checkAgainstVault` after the outcome is known**, not inside the turn queue: it
  covers the prompt and any queue wait. The check unloads the key, which drops its windows, and S6 asserts that no window is
  open afterwards. `sshAgentManager.ts` is 799 lines.
- **The keychain filter lives in the reconciler**, not in `storageManager.ts` (which is frozen at its ratchet baseline and does
  not know what is loaded): `noteChange` still runs for every event, so a read of a key not served yet sees its slot written.
  In the third round the filter became a name check first (`isPrivateKeySlot`), then the agent's slot index
  (`SlotStamps.served`/`retired`/`serves`, fed by `serve` and `retire`), so no event builds an array of the served keys; the
  few keys waiting to be read again are checked one by one. C9 counts the walks: red before the change with *a password slot:
  not even the index: actual { loadedOf: 1, servesSlot: 0 }, expected { loadedOf: 0, servesSlot: 0 }*.
- **Third round, each watched red first:** S2c (a stale refusal of an UNUSABLE value must be read again — the old `servable`
  checked the slot stamp only when parsing succeeded): *the refusal says the read is out of date: actual undefined, expected
  true*; M3 (the mark-clearing write queued behind a read cleared a mark given again after Restore): *the old removal does
  not clear the new mark: actual undefined, expected true* — the write now runs only while the entry is still in the Trash
  (or, for an unusable value, while no key is served from it); P1 (an apply of 25 password slots read the keychain 25 times):
  *no read before a write of a kind the agent does not serve*, now zero reads, and only private-key slots are compared (P2).
  `sshAgentManager.ts` stayed at 800 lines by moving the closed-window refusal into `servable`.
- **The independent security review (Fable, read-only; nothing blocking).** (1) `letAllGo` now unloads the keys WAITING to be read
  again too (not just forgets them), so a read already under way refuses to serve: U19 was red with *a read begun before the
  failure does not serve the key after it: actual true, expected false*. (2) **Three guards could be deleted with every test green**,
  because the rig echoes this window's own keychain writes: every write is heard twice and a held read is already stale before
  the action under test. `sshAgentSingleEvent.test.ts` proves each with ONE event or none (the other window's write is a single
  keychain word; a Trash move or *Remove from SSH Agent* sends none). Guard removed, test red: `SlotStamps.removed` in `unload`:
  E1, *Expected values to be strictly equal* (the Add's read was served; M2 and C2 stayed green); `foreignSlot`, and separately
  the always-`noteChange` moved behind the filter: E2, *what was read is out of date: actual true, expected false*; the vault
  re-check in `unservable`: E3, *Expected values to be strictly equal: actual true, expected false* (U14 stayed green through the
  delete's echo). All restored; the working tree matched the commit afterwards. (3) S6's `windowOpen` assertion was false by
  construction once the key is unloaded: it now serves the key again after Restore and asserts that the next signature ASKS
  (the dead answer's window does not carry). U3's "start-up sweep skips the Trash" is now `startUpSweep(r)`, which also
  records the slots it read: with the filter in `markedButUnloaded` removed it was red with *the start-up sweep skips the Trash:
  it does not even read the key: actual { served: 0, slotReads: [ 'a1_k:sshPrivateKey' ] }* (F2 and M3b clear the mark first,
  so they cannot exercise the filter; they use the same helper and assert no reads).
- **Sixth round (security): the interest check is gone.** Round 5 still skipped the tell for a slot found empty by the read
  before its delete: another window could store a key after that read, a load could read it, and the apply's delete landed with
  no event. P7 was red with *the drop moved the stamp whatever the apply found there: '0.0.0.0' both*. A read whose result may
  not be used is no read, so the read and the whole interest machinery of round 4 were removed (`ProfileChanges.on`'s third
  parameter and `anyoneHolds`, `reconciler.holdsSlot` public, `SlotStamps.begin`/`end`): `dropOne` deletes and tells, always.
  P3 and P5-P7 assert it; P4 and the `anyoneHolds` test went with the code. The coordinator's wording ("the interest check only
  decides whether the old value is read first") described a read that no longer exists. The help sentence now says saving a key
  reloads it only when the entry is already served; any other entry still needs Add to SSH Agent (five languages, changelog).
- **Fifth round (security).** The fourth round's interest check opened a race: the check said nobody holds the slot, the delete
  was awaited, an Add to SSH Agent began and read the old value, and the drop was never told, so a keychain that does not
  deliver this window's own event let the load serve the deleted key. Now EVERY private-key slot deletion is told after it has
  completed (`dropOne`), and the interest check only decides whether the old value is read first, so a slot that held nothing
  is not told as a change. P5 (*each told once, with the slot already gone*) and P6 (*the delete moved the stamp, so the load
  does not serve the key it read*, a `SlotStamps` read begun while the delete is gated) were red with the told-only-when-held
  condition restored, and green after. P3 now builds the expected slot names with `privateKeySecretKey` per id. The cost: an
  apply tells one cheap event per dropped slot (each costs the reconciler a walk of the few served keys).
- **Fourth round.** M3b (Trash, Restore, no Add) was red with *the mark goes, as for a Trash move with no restore: actual true,
  expected undefined*; the third round's "still in the Trash" condition was dropped, so the clear runs unless a key is served from
  the entry (M3 now does a real Add). C10 was red with *a and b were not looked at for the slot of c: actual [ 'c', 'a', 'b' ]*.
  P3 was red with the interest check removed (*nobody holds these slots, so nobody is told*) and S1c with every slot held
  (*no read of a slot nobody holds*); both were restored. **The interest is stated by the subscriber**
  (`ProfileChanges.on(…, holds)`; the agent says `reconciler.holdsSlot`: served, waiting, or being read — `SlotStamps.begin`/`end`
  count the reads under way, and a read that throws leaves its slot counted, which costs one keychain read and nothing else); a
  listener that says nothing holds every slot. **Queued re-reads are coalesced** (`queuedReads`), which no test can tell apart
  from two queued: the second task finds the entry already served and does nothing, so only the count of tasks differs.
- The help sentence went to `setup`, not `usage`; the size ratchet baseline of `storageManager.ts` fell from 1015 to 1002.
- **CodeRabbit review of the pull request (2026-12-05).** Each finding was checked against the code first; all held. Each
  behaviour fix was red first, on the unchanged code:
  - *A Remove while the socket opens* (E4, a held `listen`): red *the load does not say it served a key that is gone: true !==
    false*. `load` now compares the generation it served after `ensureStarted` and refuses; a socket that opened with no key is
    closed unpublished (`publish`).
  - *A window opened before the vault check* (S6, the row's observer registered before the late answer): red *the observer never
    saw a window open: [ true ]*. `settle` checks the entry before `openWindow`; the check before signing stays.
  - *A superseded timeout* (C2c): red *[ 'k' ]* unloaded. Ownership is per attempt: the attempt notes the served generation
    before it reads, and its timeout revokes nothing when a load served the key since. Left as is: the hung read's late
    answer can still serve the CURRENT value again as a new generation (a serve does not move the slot stamp); that value is
    the one now in the slot, so nothing stale is served, and a window opened on the added key meanwhile ends (the next
    signature asks): it fails closed.
  - *The window closing during a re-read* (D2): red *its mark is not cleared: undefined !== true*. `KeyReconciler.stop()`,
    called first by `SshAgentManager.dispose()`, drops the waiting reads; C11 pins it over fakes.
  - *An apply that writes a plaintext key AND sets the entry's PIN* (S1d, an `importBundle`): red *K2 is not served: true !==
    false*. The apply is bracketed by `apply: 'begins'` / `'ended'` (`profileChanges.ts`); a key it retires is revoked at once
    and read only after the end (also of a failed apply, S3e), with the details as left. S1d and S3e are also red with the
    end-of-apply read removed. S1e (unchanged key keeps its window, one read) was green from the start, a guard. S3a and S3b
    now record the apply edges.
  - *A PIN refusal told as "Fix the key"* (U8): red on the notice. `keyFromOpened` marks the refusal `pin` with
    `pinFieldRefusal`, the automatic opener's own test; the notice cause `'pin'` says the key needs its PIN and names
    *Add to SSH Agent* (C8 over fakes).
  - Docs and help: the Known limit below (trash and restore before the poll); help, in five languages, names the PIN
    exception and that another window's delete or Trash move is seen at this window's next sync poll or signature request.
  - Tests: S5 and S6 wait for the dialog with `promptShown` (a dialog that never shows fails at once instead of hanging);
    `sshAgentSlotRoads` reads the syntax tree and lists each site by identity (function and printed call), with companions
    for a swapped call and an `https://` string before a call; U7 asserts the invalid value never reaches the log; U10 and
    F3b assert the served key exists and is the one written (`servedFingerprint`); F3b restores the entry whose task
    rejected and has its own chain serve a new key.
  - *Another window's apply protects the entry after this window served its new plaintext key* (coai, Blocking; S1f,
    two windows, the slot word first and a tree-only poll later): red *K2 does not stay served once the entry asks for its
    PIN: true !== false*. A served key remembers whether its entry was PIN-protected when it was loaded (`LoadedKey.pinProtected`);
    a tree event that finds the entry under a PIN it was not loaded under retires the key and reads it again with the current
    details, which refuses it as `pin`. S1 and U8 had made a served key's entry PIN-protected without loading it under the
    PIN; they now load it as *Add to SSH Agent* does after the PIN (`serveUnderPin`), and U8 asserts that a tree change of
    such an entry reads nothing.
  - Lines: `sshAgentManager.ts` stays under 800 (the `loadMarked` loop moved to `loadMarkedKeys` in `sshAgentReconcile.ts`,
    `revokeAll` inlined into `dispose`); the ratchet baseline of `storageManager.ts` fell from 1002 to 1000.
- **Follow-up, #439 (2026-12-06, the owner's hand check of 1.26.0):** step 4's road did not fire as promised. `changeToken`
  was called only by the sync cycle, deep in an account's cycle (after the location, the unlock and the decrypt), and only
  with auto-sync on; *Refresh* repainted a tree that reads the memento afresh and told the storage's subscribers nothing.
  So the tree showed another window's Trash move while the agent kept the key until a signature, which let it go silently
  (one entry is silent). Fixed on the storage's one road: `StorageManager.catchUpWithOtherWindows` (`foreignTreeWrites.ts`)
  `touch`es a tree written since the last look as a `foreign` change; *Refresh* (`refreshView`), the start of every sync cycle
  and `changeToken` call it; after the coai gate, also the agent before a key listing and a signature's vault check
  (`lookElsewhere`), so an idle window needs no Refresh or sync; after the code gate, an account no longer listed (seen
  before, or a served key's) is told as removed. A `foreign` change, and a signature refused for a gone entry,
  tell even one key that went (`sshAgentOtherWindow.test.ts`, X1-X8; red on the roads before the calls were added).

END OF PLAN
