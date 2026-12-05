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
`applyBundle` emits once more at its end with `whole: true` (secrets and tree both final); the `SecretStorage`
listener emits the same for a foreign write of a private-key slot. The set is plain TypeScript, no `vscode` (rule 3 of
`PROJECT.md`); a throwing listener is caught and cannot fail the write.

**The agent subscribes once**, in `sshAgentWiring.ts` (`connectAgentToStorage`, next to `connectAgentToLock`; a deleted
subscription must be a red test, as that file's header says). `SshAgentManager.reconcile(accountId, scope)` runs
for each loaded key of that account (the account id guards two accounts with one entity id):

1. **Synchronous part, before any `await`:** the node is absent, or `isInTrash` (`trash.ts:47`) → `unload`. If it
   was trashed, also clear the flag (`updateDetailsFields(sshAgent: undefined)`, the same as *Remove from SSH Agent*).
   Because `touch` runs right after the tree write and before `forgetEntitySecrets`, a delete unloads the key before
   its secret is removed.
2. **Only when the key slot may have changed** (the event names this entity, `whole`, or a foreign secret event for its
   slot) — **the key is first RETIRED, synchronously** (F0): revoked, out of the served list, the agent left running, its
   windows set aside. A request that arrives while the stored key is read is answered by no key. Then one read through the
   SAME `automaticOpenerFor` that `load` uses (never a prompt), by `load` itself:
   - same fingerprint → the new object gets the set-aside windows back (`carryWindows`, only after the comparison);
   - a different, parsable key → a **new generation, which inherits no window**; log + one notice;
   - absent, unparsable, sealed by an entry PIN, or the read throws (F3: a value that cannot be verified is not served) →
     the key stays out, the flag is cleared, the reason is logged, one notice.

   Several events run one after the other (a promise chain); a task that rejects is logged and the chain goes on (F3). A
   newer event while a key waits is not lost: it bumps the agent's slot counter and the read is taken again (up to 3 times).
3. **`load` re-checks before `serve`**, in the same turn (no `await` between): the entry is present and outside the Trash,
   and the slot counter is what it was before the read began (F1: a key read before an edit is never served). `wants`
   skips the Trash.
4. **Another window's tree write (F2).** The memento has no change event, so a Trash move made in another VS Code window
   reaches no agent. Checked: the only cross-window tree detection is `changeToken` (`storageManager.ts:227`), which the sync
   poll calls and which `touch`es on a foreign write — so the event, and this plan, hear it at the next poll. No new channel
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
- **No window crosses to a DIFFERENT key.** Only a re-read that finds the identical fingerprint gets the windows back.
- **No secret read added by an unrelated edit.** The event carries ids only. The only secret reads are `refresh`'s, by the
  same opener as `load`, for a loaded key whose own slot (or a whole-profile apply) changed.
- **A sync that changes only other entries keeps every key and its window** (U10): it retires and re-reads each served key
  (a `whole` event cannot say which slots changed), which costs one read per key and a brief gap with no key served.
- **No flag write from a foreign window's event on a deleted node**; no loop: the flag write emits a tree event, and
  that finds the key already unloaded.
- Nothing grows: one listener set, one promise chain, no stored state. No new persisted field.

## Build order

1. Red tests (below), each watched failing for the stated reason (a mutation of the code under test where the code is written
   before its test, named in the pull request).
2. `profileChanges.ts` (new, `vscode`-free) and `storageManager.ts`: the listener set, `onDidChangeProfile`,
   `touch(accountId, scope?)`, `setPrivateKey`/`deletePrivateKey` name their entry, the end of `applyBundle` says `whole`,
   the `SecretStorage` listener forwards a foreign key. The file is held by the size ratchet at 1015 lines: `quarantine`
   moves to `idQuarantine.ts` to pay for the new lines.
3. `sshAgentReconcile.ts` (new, `vscode`-free): `KeyReconciler`, `servable`, `markedButUnloaded`; `sshAgentManager.ts`
   (783 of 800 lines allowed): `retire`, `stopWhenEmpty`, `carryWindowsTo`, `loadedOf`, `slotChanged`, the check in `load`;
   `signingFor` moves to `sshAgentKeys.ts`, `carryWindows` to `allowWindows.ts`, the two notices to `sshAgentTexts.ts`.
4. `sshAgentWiring.ts`: `connectAgentToStorage`, pushed to `context.subscriptions`.
5. Docs, then the sweep: every module that builds a private-key slot's keychain key is on a pinned list (a test).

## Tests

New `src/test/sshAgentUnloadsChanged.test.ts`, a real `StorageManager` over the fakes of `twoWindowsWorld.ts` and the real
manager (`sshAgentManager.test.ts` helpers), through `wireSshAgent`. "Signs nothing" = the key object captured
before the event returns `undefined` from `sign`.

| Test | Asserts |
|---|---|
| U1 delete | `deleteNodeRecursive` of a loaded key: `isLoaded` false, the captured object signs nothing, the agent stops when it was the last |
| U2 folder with children, bulk | only the loaded keys under the folder go; a loaded sibling stays |
| U3 trash | `moveToTrash` unloads and clears the flag; `restoreFromTrash` re-serves nothing; `loadMarked` skips a trashed marked entry |
| U4 edit, other key | a new fingerprint is served as a new object; a window opened on the old key is gone (`windowsFor` empty); the old object signs nothing; one notice |
| U5 edit, same key | the old object is revoked, the new one signs, the window is kept, no notice |
| U6 clear the key | unloaded, flag cleared, one notice |
| U7 unparsable replacement | unloaded, flag cleared, the log names the reason and holds no key text |
| U8 PIN-sealed replacement | unloaded with the PIN sentence, no dialog |
| U9 unrelated edits | rename, a field, a move to a folder, the mark: the very same object, window kept, the keychain read count unchanged |
| U10 sync pull | an apply that changes only another entry keeps the key and its window; one that swaps the key replaces it with no window; one that drops the entry unloads |
| U11 restore | `importBundle` of a bundle without the entry unloads |
| U12 account removal | keys of that account go; another account's key stays |
| U13 other window | the keychain event for the slot after a delete: unloaded; for another entry's slot: nothing |
| U14 load racing delete | the entry is deleted while `load` awaits the read: nothing is served |
| F0 the gap | while the stored key is read (held), the old object signs nothing, the agent offers no key, a request is refused with no prompt; the replacement is served after |
| F1 load racing edit | `load` read A, the slot became B: A is not served, the refusal says `changed` |
| F2 other window | a Trash move in another window is not heard at once (the known gap, pinned), is heard at the next `changeToken` poll, and `loadMarked` never serves it |
| F3 a read that throws | that key goes, the mark is cleared, the log says it could not be verified, and a later event still replaces another key |
| F3b a task that rejects | the rejection is logged, the key had already gone, the next task runs |
| U15 listener fault | a throwing listener fails neither the write nor the unload |
| U16 wiring | disposing the link from `wireSshAgent` leaves the key served (the guard that the link is what unloads) |
| U17 scopes | the slot write names its entry, a tree write names nothing, an apply says `whole`, a foreign keychain write names its key |
| U18 undecidable | when the decision throws, the account's keys go |
| `sshAgentSlotRoads` | every module that builds a private-key slot's keychain key is on a pinned list; the companion proves the scan sees three known ones |
| carryWindows | windows carried to a new generation keep their deadline; nothing to carry is no new book |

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
  deleting or trashing a key entry removes it from the agent; pasting another key serves the new one with no old window.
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

## Decisions (the open questions, settled at the plan gate)

1. **Trash** unloads and clears the mark (the same as *Remove*); *Restore* re-serves nothing.
2. **Same fingerprint** keeps the window, only after the re-read confirms it.
3. **Notices:** the log always; a message only on replace and on "could not serve"; none for a delete or a Trash move the
   person made. Whether `SecretStorage.onDidChange` fires in the writing window is probed in the build: the design needs it
   only for a keychain write another window made.

## Changes

- 2026-12-05: the plan gate (coai, `proceed`, four findings, all accepted) added F0 (retire synchronously before the re-read),
  F1 (a slot counter checked in `load` before `serve`), F2 (another window's Trash move: no new channel, heard at the next
  `changeToken` poll, never served at start) and F3 (catch per key and per task) to the design and the tests.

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
  costs a brief gap with no key served and one read; the window comes back after the fingerprints match.
- **A `whole` event (sync, restore, import) retires and re-reads every served key**, because it cannot say which slots changed.
- **Not probed:** whether `SecretStorage.onDidChange` fires in the writing window (needs a real VS Code). The design does not
  depend on it; a second event after an own write only reads once more.
- **No `ssh-agent-itest.cjs` leg**: the unit tests hold the very object the socket server serves (`keys()` is the manager's own
  list), so a real `ssh-keygen -Y sign` would observe nothing more.
- The help sentence went to `setup`, not `usage`; the size ratchet baseline of `storageManager.ts` fell from 1015 to 1002.

END OF PLAN
