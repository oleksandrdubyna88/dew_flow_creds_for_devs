# PLAN — every window shows every open bridge, a green dot on an open one, and a Bridges section to close any

> Status: **IMPLEMENTED, 2026-12-03** — merged as #412 (squash bcb7b42c); the owner's pilot check passed the same day (pilot `bcb7b42`, two windows: the dot, the Bridges section, Close from the other window). Released in extension 1.25.0 (2026-12-03) behind the switch of the parent's §4.5, which is off in that build, so no user reaches it until the parent's E4.1. Follow-up: the open item at the end of ## Changes. Scope: the VS Code extension's Remote Bridge rows and tree (finding F-M7-8 of
> [PLAN_remote_bridge_scoped.md](../todo/PLAN_remote_bridge_scoped.md), and the owner's two asks of 2026-12-02).

## Symptom and goal

The owner's check 10 (2026-12-02, pilot d7110e3): with two VS Code windows on one PC, the window that holds a bridge shows its row as open;
the other window shows the same row as closed and offers *Open Remote Bridge…*, which only logs "kept by another window" (F-M7-8). The
owner, 2026-12-02:

1. An open bridge shows as open in **every** VS Code window of the PC.
2. A **green dot** stands right of the entry's name while its bridge is up.
3. A **Bridges** section at the very top of the tree (above the Search row). Expanded, it lists **every** active bridge of the PC, whichever
   window holds it, each with a checkbox; clearing the checkbox closes that bridge.

Done when: in window B (not the holder), the row of a bridge held by window A reads `:bridged`, shows the dot while A's session is `open`,
offers *Close Remote Bridge*, and that Close (or clearing the checkbox in B's Bridges section) ends A's bridge within one heartbeat plus
one poll (about 8 s); after it, both windows show it closed.

## Why it happens (verified)

- The row's state is this window's only: `src_vs_code/src/extension.ts:206` `provider.isBridged = … bridgeSessions.has(key) ||
  bridges.isOpen(key)`; `BridgeSessions.has` (`src_vs_code/src/bridgeSessions.ts:75-78`) reads this window's own map.
- What windows share today is the owner lock only: `windowOwnership` (`bridgeSessions.ts:26-56`) takes a `WindowLock` in
  `<storage>/bridge-owners/<sha256(key)[0:32]>/` (`bridgeWiring.ts:42`), whose `holder.json` holds `{ id, at }` beaten every
  `HEARTBEAT_MS` = 4 s; a holder older than `LOCK_TTL_MS` = 15 s is dead (`windowLock.ts:67-70`). It says nothing of the key or the state.
- The menu pairs: `:bridged` offers *Close*, `:nobridge` offers *Open* (`treeRowText.ts:207-211`, `package.json` `viewItem` clauses).
- The root rows: `getChildren` puts `{ kind: 'search' }` first (`treeDataProvider.ts:352`). The tree view is made with
  `vscode.window.createTreeView` (`extension.ts:231`), so `onDidChangeCheckboxState` is there (engine `^1.93.0`).

## Design

**A board beside each owner lock.** The holding window writes `state.json` = `{ id, accountId, nodeId, state, at }` into the same owner folder, where `id` is its lock acquisition id (the `Holding.id` of `windowLock.ts`):
at every session state change and at every heartbeat (atomic: a draft, then `rename`, as `WindowLock.write` does). The release of the lock removes the folder, and the file with it.
The key is `<accountId>:<nodeId>` (no secret: the same ids the tree already persists); `state` is the `SessionState`.

**Every window reads the board** (new `src_vs_code/src/bridgeBoard.ts`, no `vscode`): every 4 s it lists the owner folders and keeps an
entry only when its `holder.json` is fresh (`now - at < LOCK_TTL_MS`) **and** its `state.json` parses, is not `closed`, and names the SAME `id` as `holder.json` (a crashed holder's state under a new holder is no entry). A changed
set repaints the tree. A missing, empty or broken file is "no entry", never a throw.

**The row.** `isBridged` = this window's session, or the old road, or a live board entry. The dot: the description starts with `🟢`
when the state is `open` (this window's session state, else the board's). Not for `connecting`, `waiting` or `locked`: those are not up.

**Close from any window.** *Close Remote Bridge* on a bridge this window holds: as today. On one another window holds: write
`close-request.json` = `{ id, at }` (the `id` the board showed) into its owner folder; the holder reads it at each heartbeat and acts only on its own `id`; closes the session (the same `close` path,
so its lock and `state.json` go) and deletes the request. The asking window waits up to 10 s until the lock has no live holder (the owner folder gone, or `holder.json` naming another acquisition that went stale): only that is "closed". A lock another acquisition took meanwhile (a reloaded window restored the bridge) is not closed: that acquisition is asked once too. An unreadable file is "unknown", never success. With no board entry but a fresh lock, the request goes to that lock's id; this window drops the restore record only after "closed". The holder that honours a request drops the restore record itself, and a second clear of a row whose close is in flight is ignored. Then it says
"closed" or "the close could not be confirmed; it may still be open" (a lock it cannot read gives this answer too). A request is dated at the start of the asker's wait; one
10 s old (`REQUEST_TTL_MS` = the wait) is ignored and deleted by the holder that reads it, so a holder never obeys it after the asker said "still
open", and a request for a dead holder does not close a later bridge. A folder without `holder.json` (a take in progress) is "unknown".
While a section close runs, its row says `closing…`; a close that throws is logged and told.

**The Bridges section.** A new root `{ kind: 'bridgesRoot' }` above Search, label `Bridges`, description `N held, M open` (or `none`; with the dot in front when one is open), collapsed
by default and remembered like every root. Its children `{ kind: 'bridgeRow', row }`: label the entry's name (looked up in this window's
storage by key; the key when the entry is unknown here), description the state and `this window` / `another window`, the dot when open,
`checkboxState: Checked`. Clearing a checkbox runs the same Close as above; when the close is not confirmed, the row is drawn checked again (a repaint from the board). With none open: one inert row "No bridge is open". The view
sets `manageCheckboxStateManually: true`.

The section, the dot and the board read exist only with the new flow (`BRIDGE_FLOW_ENABLED`, on in the pilot): off, no window writes the board.

Out of scope: a different VS Code profile or another PC (another storage folder); the old road (`SshBridgeManager`, the switch of §4.5 off)
stays this window's only; F-M7-1 (a locked holder keeps the hold).

## Files

- New `src_vs_code/src/bridgeBoard.ts`: write/delete `state.json`, read the board, write/read/clear `close-request.json`. Pure, an injected
  fs (the `LockFs` shape) and clock.
- `src_vs_code/src/bridgeSessions.ts`: `onState` and each beat also write the board; a beat reads the close request.
- New `src_vs_code/src/bridgesSection.ts`: the root and row items (the tree provider is at 798 lines, so not there).
- `src_vs_code/src/treeDataProvider.ts`, `src_vs_code/src/types.ts`: the two kinds, the dot in the row description.
- New `src_vs_code/src/bridgeBoardWiring.ts`: the window's board watch (`windowBridges`), `isBridgedAnywhere`, the section rows, the
  checkbox handler and what a Close tells. New `src_vs_code/src/bridgeCloseAnywhere.ts`: Close of a bridge, here or held elsewhere.
- `src_vs_code/src/extension.ts`: wires them; `src_vs_code/src/commands/agentCommands.ts`: *Close Remote Bridge* uses `closeAnywhere`;
  `src_vs_code/src/treeExpansion.ts`: the root's expansion key.
- `src_vs_code/package.json`: no new command (the checkbox is the action).
- Docs: `research/module_extension.md` (the board, its diagram), `research/module_tests.md`, `src_vs_code/CHANGELOG.md`.

## Growth budget

- `state.json`: one per held bridge (a handful per PC), about 100 bytes; retired by the holder's release; a crashed holder leaves it, and it
  is ignored because its `holder.json` goes stale (15 s); the next take of that lock overwrites it.
- `close-request.json`: at most one per bridge; retired by the holder at its next beat (obeyed, or deleted when 10 s old or for another acquisition); one left for a crashed holder stays until the next take of that lock breaks the stale folder.
- The poll: one `readdir` and two small reads per owner folder every 4 s per window; no process is spawned.

## Changes

- 2026-12-02, plan round 1 (coai, 1 of 2 reviewers): state and close request bound to the lock acquisition id; close confirmed by the lock; an unconfirmed close re-checks the row.
- 2026-12-02, own code review (an Opus judge, 8 findings): "closed" only with no live holder (a re-taken lock is asked once); the holder drops the restore record; a fresh lock without a state is closed there; overlapping reads ordered; the section only with the new flow.
- re-reviewed 2026-12-02
- 2026-12-02, coai code round (4 of 8 reviewers, 9 of 10 findings taken): a request lives as long as the asker waits; a folder without a holder is unknown; an unreadable lock closes nothing; no board with the flow off; a `closing…` row; a failed close is logged and told.
- 2026-12-02, PR #412 CodeRabbit: with no board entry, a folder without `holder.json` or a broken one is unknown (no Close here); the no-answer message no longer claims another window; a failed release while obeying a request still drops the record, but a stop that throws (the session still held) keeps it (whole-plan re-review).
- re-reviewed 2026-12-02 (an Opus judge, whole plan against the code: text fixed; follow-ups: a holder frozen past 15 s with no board entry is closed "here" and loses its restore record; a beat that resolves after `release()` can republish into a folder the same window re-took)
- 2026-12-02, PR #412 CodeRabbit rounds 2 and 3 (defect fixes inside the release fence, no new decision): the late-beat follow-up is fixed (a beat that ends after `release()` never makes the lock ours again, nor passes on a close request it read before); a stop that throws keeps the connection, so a second Close stops it before the lock goes.
- 2026-12-03, done: #412 merged (bcb7b42c); the owner's pilot check passed ("check passes", pilot bcb7b42); the plan moves to `research/`. Open follow-up, not fixed: a holder frozen past 15 s with no board entry is closed "here" by another window, which drops its restore record.

## Build order

1. `bridgeBoard.ts` and its tests (RED first). 2. The holder writes the board and obeys a request. 3. `isBridged` + the dot.
4. The Bridges section + checkbox. 5. Close of a bridge held elsewhere. 6. Docs, CHANGELOG, then the pilot on the PC.

## Test plan

- BB1: a written state reads back; a stale `holder.json` (16 s) hides it; a broken or empty `state.json` is no entry; `closed` is no entry.
- BB2: a close request is seen by the holder's beat, the session closes, the request and the state are gone.
- BB3: a request 10 s old (the asker's wait) is ignored and deleted; a request with another acquisition's `id` is ignored and deleted (release and re-take while a request waits).
- BB3b: a fresh `holder.json` of a new acquisition beside an old `state.json` is no entry.
- BB3c: the asker reports "closed" only when the owner folder is gone or `holder.json` names another id that went stale; an unreadable `holder.json` during the wait is not success.
- BB4: `entityContextValue` gets `:bridged` for a board-only bridge; the description starts with `🟢` only for `open`.
- BB5: the section lists two bridges whose lock and state files two "windows" wrote into one temp folder, `N held, M open`, and the empty row with none.
- BB6, in parts: a close request is obeyed by the holding `BridgeSessions` at its beat (BB2); `closeElsewhere` waits on the lock files with a fake clock (BB3c); a cleared checkbox runs the Close, shows `closing…`, and on no answer the row is checked again (a stand-in `closeAnywhere`). No single test runs all three together; the pilot does.
- Pilot: the owner, two windows, check 10 again plus the dot and the section.

## Definition of done

The tests above pass with the full suite; the docs say how windows share bridge state; F-M7-8 in
[PLAN_remote_bridge_scoped.md](../todo/PLAN_remote_bridge_scoped.md) points here as fixed; the owner's pilot check passes; this file moves to
`research/`.
