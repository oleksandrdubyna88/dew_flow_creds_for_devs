# PLAN — a deleted or replaced key leaves the SSH agent

> Status: **plan only, nothing implemented yet, 2026-12-05.** Scope: the extension's SSH agent manager and wiring
> (`sshAgentManager.ts`, `sshAgentWiring.ts`), one event in `storageManager.ts`, their tests, the docs. Issue
> [#257](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/257), defect D4 of
> [PLAN_ssh_allow_longer_windows.md](../research/PLAN_ssh_allow_longer_windows.md) §3 (deferred there by the owner, 2026-10-20).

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
   slot): `refresh` — one read through the SAME `automaticOpenerFor` that `load` uses (never a prompt):
   - same fingerprint → nothing (generation and window kept: it is the same key);
   - a different, parsable key → `serve` again: a **new generation, which inherits no window** (`serve` `:254` already
     forgets the key's windows), the old object revoked; log + one notice: *"{name}" was replaced; its allow window ended*;
   - absent, unparsable, or sealed by an entry PIN (the automatic opener refuses it) → `unload`, clear the flag, log the
     reason, notice: *"{name}" was removed from the SSH agent because its key changed and cannot be served; add it again*.

   Several events for one account run one after the other (a promise chain), and the key text is never logged.
3. **`load` re-checks before `serve`**: node present and not in the Trash, in the same turn as `serve` (no `await`
   between). `wants` skips the Trash.

**Edit: reload, not unload.** Reasons. Security: the reload is a new generation, so no window of the old key carries over,
and the old object is revoked first, so the old bytes sign nothing after the write lands — the same outcome as an unload.
UX: `ssh` and `git` keep working after a person fixes a key they had loaded; an unload would break the next `git push`
with no hint. Unloading is kept for every case the new key cannot be served without asking (PIN, unparsable, cleared).
A rename or a note does not touch the slot, so it never reads the key (test U10).

**The flag stays consistent**: `sshAgent: true` means "serve this key now"; it is cleared exactly when the manager
unloads an entry that still exists. A deleted node takes its flag with it. Restore from Trash re-serves nothing (the
person clicks *Add to SSH Agent* again); the alternative is the first open question.

## What must stay true

- **Fail closed:** a deleted, trashed or replaced key cannot sign after the write that removed it. The unload is
  synchronous with the tree write (step 1); the replacement is revoked before the new key is served. A key read in
  flight is dropped if the entry vanished meanwhile (step 3).
- **No window crosses a generation.** The new key gets `serve`'s fresh generation; `endWindows` is not needed.
- **No secret read added by an unrelated edit.** The event carries ids only. The only secret reads are `refresh`'s, by the
  same opener as `load`, for a loaded key whose own slot (or a whole-profile apply) changed.
- **A sync that changes only other entries keeps every key, generation and window** (U11).
- **No flag write from a foreign window's event on a deleted node**; no loop: the flag write emits a tree event, and
  that finds the key already unloaded.
- Nothing grows: one listener set, one promise chain, no stored state. No new persisted field.

## Build order

1. Red tests U1-U19 (below), each watched failing for the stated reason.
2. `storageManager.ts`: the listener set, `onDidChangeProfile`, `touch(accountId, entityId?)`, the end-of-`applyBundle`
   emit, the `SecretStorage` forward. No `vscode` type added.
3. `sshAgentManager.ts`: `reconcile`, `refresh`, the re-check in `load`, `wants` skips the Trash. The file is near its
   complexity limits (see the constructor's comment): the new logic goes in a new `vscode`-free module
   `sshAgentReconcile.ts` (pure decision: `{ keep | unload | replace | refresh }` from node, trash, event, fingerprints) that the
   manager applies.
4. `sshAgentWiring.ts`: `connectAgentToStorage`, pushed to `context.subscriptions`.
5. Docs, then the sweep: grep `touch(` and every `secrets.store|delete` / `globalState.update(nodesKey` in `src/` and list
   which emit, in the PR.

## Tests

New `src/test/sshAgentUnloadsChanged.test.ts`, a real `StorageManager` over the fakes of `twoWindowsWorld.ts` and the real
manager (`sshAgentManager.test.ts` helpers), through `wireSshAgent`. "Signs nothing" = the key object captured
before the event returns `undefined` from `sign`.

| Test | Asserts |
|---|---|
| U1 delete | `deleteNodeRecursive` of a loaded key: `isLoaded` false, the captured object signs nothing, the agent stops when it was the last |
| U2 folder with children, bulk | only the loaded keys under the folder go; a loaded sibling stays |
| U3 trash | `moveToTrash` unloads and clears the flag; `restoreFromTrash` re-serves nothing; `loadMarked` skips a trashed marked entry |
| U4 edit, other key | a new fingerprint is served; the generation rose; a window opened on the old key is gone (`windowsFor` empty); the old object signs nothing; one notice |
| U5 edit, same key | same generation, window kept, no notice |
| U6 clear the key | unloaded, flag cleared, one notice |
| U7 unparsable replacement | unloaded, flag cleared, the log names the reason and holds no key text |
| U8 PIN-sealed replacement | unloaded with the PIN sentence, no dialog |
| U9 unrelated edits | rename, notes, move to a folder, flag edit: loaded, generation kept, `getPrivateKey` count unchanged |
| U10 sync pull | `applySnapshot` that tombstones the entry unloads; one that swaps the key replaces; one that changes only another entry keeps all three of key, generation and window |
| U11 restore | `importBundle` of a bundle without the entry unloads |
| U12 account removal | keys of that account go; another account's key, even with the same entity id, stays |
| U13 other window | the fake `SecretStorage` fires a change for the slot after a delete: unloaded; for another key: nothing |
| U14 doors | the agent's delete (`mcpHooks` trash path) and burn-after-use unload (through the storage the doors share) |
| U15 load racing delete | the entry is deleted while `load` awaits the read: nothing is served |
| U16 wiring | `wireSshAgent` subscribes; its disposal on `context.subscriptions` stops the handler |
| U17 listener fault | a throwing listener does not fail `deleteNodeRecursive`, and the key is already unloaded |
| U18 scan | every file naming `privateKeySecretKey(` is in a pinned list (`storageManager`, `secretMaps`, `secretKeys`, …); a new one fails naming file:line; the companion proves it finds `secretMaps.ts` |
| U19 loop | the flag write after an unload emits once more and ends (no second unload, no write) |

`ssh-agent-itest.cjs` gets one leg only if the build finds a real-socket difference: a real `ssh-keygen -Y sign` after a
delete must be refused. The unit tests pin the object that would sign; the leg observes the socket (a delegated
control is a request until observed — `one-road-in`).

## Docs

- `research/module_extension.md`, the SSH agent table (§ *The SSH agent*, ~line 6297): a row *A deleted or replaced key leaves the agent*,
  with the road list, the edit rule (reload, new generation, no window) and the limit that the heap keeps the old key until
  GC (the manager's own memory-limit comment).
- `CHANGELOG.md` `[Unreleased]` → *Fixed*: one entry (#257).
- Help: the `ssh-agent` article names no removal today, but a person now sees keys disappear. One sentence is added to
  its `usage` in `helpEn/De/Es/Ru/Uk.ts` (English first, button names stay English, `PROJECT.md` rule 7):
  deleting or trashing a key entry removes it from the agent; pasting another key replaces it and ends its allow window.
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

## Open questions

1. **Trash:** unload and clear the flag (chosen: same as *Remove*, nothing re-serves by surprise), or keep the flag and
   re-serve on restore? The second needs a restore hook and silently serves a key.
2. **Same fingerprint:** keep the window (chosen: it is the same key) or always start a new generation on any write of
   the slot? The second also ends a window at a PIN protect or a no-change sync apply.
3. Does `SecretStorage.onDidChange` fire in the writing window too, and does it carry the key? The design does not need it
   for local writes (they emit from `touch`), only for the foreign-window road; probe it in the build before U13 is written.
4. A notice for every replacement or only the surprising ones? Chosen: log always; notice for replace and for
   "could not serve"; none for delete and trash, which the person did.

## Definition of Done

- [ ] U1-U19 written first and watched red, then green; `npm test`, `npm run typecheck` and lint clean.
- [ ] The sweep of §Build order step 5 recorded in the pull request, method named.
- [ ] Docs in all four places, help in five languages.
- [ ] coai gate: `review_plan` reached `proceed` before the tests; `review_code` ran; every finding resolved.
- [ ] Plan promoted with its deviations; `plan-lifecycle` clean; the release cut or "nothing shipped" said.

END OF PLAN
