# PLAN — a vault lock in any VS Code window ends the SSH signing windows of every window (#270)

> Status: **IMPLEMENTED, 2026-12-06.** On `feat/lock-ends-every-window`: not merged, not released. Deviations: `## Changes`; the stories and what each proved: [PLAN_lock_ends_every_window_E1.md](PLAN_lock_ends_every_window_E1.md). Owed: §10's open boxes (the security review, the owner's hand check, the owner's answers to §8, the release).
> Scope: the extension's SSH agent (`src_vs_code/src`): `lockSignal.ts` (new, no `vscode`), the holder of the window book, the server's second look, the wiring, the texts, the help in five languages, the README. No server, CLI or MCP change.

Issue: [#270](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/270), the open tail of #197
([PLAN_ssh_allow_longer_windows.md](PLAN_ssh_allow_longer_windows.md) §18).

## 0. Decided first: the issue describes a choice, not a defect

**Today's behaviour is what the product says it does.** The issue's own words: *"In E3: the texts say it honestly"* and
*"This issue: decide and build a cross-window lock signal"*. The owner chose the per-window scope on 2026-10-21 (Q-B,
`research/PLAN_ssh_allow_longer_windows.md:692`), every text says *"in this VS Code window"* (§1), and the code does
exactly that. So:

- this is a **feature that hardens a consent boundary**, not a fix of broken behaviour: no released text is false, and the
  CHANGELOG entry goes under `### Changed`;
- the decision the issue asks for is taken here: **build it** — the issue's title is the target, and the 1–12 h login
  windows of E3 make the per-window limit cost hours instead of ten minutes (§2);
- what stays a choice is listed in §8, each with a default, so the build does not wait.

## 1. Today — verified in the code

Method: every file below was opened at `origin/main` of 2026-12-06; the subscribers and roads were found by `grep` for
`onDidLock`, `.lock()`, `endAllWindows` and `this VS Code window` over `src_vs_code/src`, the README and `package.json`.

| Fact | Where |
|---|---|
| The lock state is one boolean in memory, per extension host (one per VS Code window) | `lockState.ts:14`; held by `VaultKeys`, `vaultKeys.ts:121` |
| `VaultKeys.lock()` wipes the cached keys, locks the state and fires an in-process `vscode.EventEmitter` as its last statement | `vaultKeys.ts:193-204`, the emitter `:110-112` |
| Three roads reach `lock()`: *Lock Vaults*, the idle timer (both through `lockNow`), a corporate deactivation | `commands/keyCommands.ts:417`, `extension.ts:377-384`, `lockNow.ts:31-37`; `corpBindingWiring.ts:150-159` |
| The agent of THIS window hears the event and ends its windows | `sshAgentWiring.ts:48-53` → `sshAgentManager.ts:335-342` → `allowWindows.ts:239-241` (no window left, `lockEpoch + 1`) |
| The window book is in memory, one per window; `SigningWindows` is the one place it is replaced | `sshAgentWindows.ts:36`, `:58-65` |
| Every window runs its own agent on its own socket and serves the keys marked for the agent | `research/module_extension.md`, the SSH agent table, row *One socket per window* |
| A signature is allowed without asking in one place, `coveringAt`; a window is granted in one place, `openWindow`; a prompt's ticket carries the lock epoch, and a moved epoch means *allowed once, no window* (`fenced-lock`) | `sshAgentManager.ts:506-509`, `:726-744`, `:567`; `allowWindows.ts:93-95`, `:109` |
| Before a signature the agent already looks for other windows' TREE writes (#439) — at arrival, after the prompt and before a grant, but **not** on the path of a request that waited behind another prompt | `sshAgentManager.ts:463-485`, `:525`, `:548`, `:710`; the waiter's path `:641-663` |
| Nothing carries a lock from one window to another | no writer or reader besides the rows above |
| The texts say *"in this VS Code window"* | `sshAgentTexts.ts:93`, `:114`, `:188-191`; `helpEn.ts:28`, `:188`, `:212` and the same lines of `helpDe/Es/Ru/Uk.ts`; `package.json:202`; `src_vs_code/README.md:41`, `:370`, `:372`; `research/architecture.md:498` |

So a lock in window A ends A's signing windows and leaves every window of B open until it runs out, B locks, B's idle
auto-lock fires, or *Ask for Every Use Again* is pressed in B.

## 2. The threat — what an open window in B allows after the person locked A

**Who.** Any process running as the person that reaches B's agent socket: an AI agent or a script in a terminal of B,
every process of a WSL distribution through the relay, a host the agent was forwarded to (a window covers a forwarded
request today, #271).

**What it gets, with no prompt.** While B's 10-minute window is open: any signature with that key — an SSH login, a Git
commit signature, a request the agent cannot name. While B's login window is open: every SSH login with that key, to
every server that accepts it.

**For how long after the lock in A.** A 10-minute window: up to 10 minutes. A login window: until the earliest of its own
end (1–12 h), B's own lock and B's idle auto-lock (`autoLockMinutes` after the person's last vault use IN B; default 720).
The person read *"Vaults locked"* in A and left; nothing on screen says B still signs.

**What it does not get.** The key itself, any other secret, or a new window: a new window still needs a click.

**Outside this plan's threat, stated plainly.** (1) A process that runs as the person AND writes the extension's storage
folder. Closed against it (Change 12): the old bytes put back (POSIX compares inode and change time too), the stamp
removed (a lock, then *unreadable*), a link or a FIFO in its place (*unreadable*). **Open, accepted:** Windows compares
bytes only; a window that never saw a stamp cannot tell "none yet" from "removed"; the folder above the stamp can be
swapped; and such a process reaches the agent's socket by other roads.
The bounds that need no signal stay: the window's own end, B's own lock and B's idle auto-lock. (2) B's vault
stays unlocked in B (Q2). (3) *Ask for Every Use Again* stays per window (Q3).

## 3. What will be true when this is done

- **C1.** In every other window of the same VS Code profile on this computer, a request that has not passed the last
  check when the lock is published is refused a signature from a window that was open before the lock: one that
  arrives afterwards asks, and one that such a window had already covered is refused. One that has already passed
  the last check may still complete (§4.3, §4.9). No answer to a prompt shown before the lock opens a window. All of
  it unless the locking window said it could not tell the others (C4).
- **C2.** The other window does exactly what a local lock does to the agent: every window of every scope ends, the lock
  epoch moves, the keys stay loaded, the next signature asks, and an answer given across the lock is *allowed once, no
  window* (`fenced-lock`). Nothing else in that window changes: its vault, forms and bridges stay as they are.
- **C3.** The other window's row, log and notice follow at its next look: a timer set to `LOCK_LOOK_MS` (2 s) while it
  has a window open — as late as that timer runs.
- **C4.** A lock is published by the first step that works (§4.1). When none works the window shows an ERROR with the
  reasons and what to do (Change 12). Its own windows have ended all the same.
- **C5.** A window never ends its windows for: its own lock seen again, the stamp it found at start, a draft file, a
  stamp that was only read. (Before Change 12 also "touched with the same bytes": a signal on POSIX now, §4.9.)
- **C6.** A window that cannot read the signal keeps no signing window, and says so once (Q5).

## 4. Design — one road out, one road in

### 4.1 The transport: a stamp file in the folder every window already shares

Three cross-window mechanisms exist. One is chosen; the other two are not used for this signal at all.

| Mechanism | Used today by | Why it is, or is not, the road |
|---|---|---|
| A `SecretStorage` change event (a push) | `storageManager.ts:130-133`, `extension.ts:417` | **No.** A lock is not a secret. Every such write moves `secretsEpoch` in every window (the next sync cycle of every account loses its idle skip) and starts the tree's keychain walk; delivery is an asynchronous message with no order against B's next signature |
| A `globalState` value, found by looking (#439) | `foreignTreeWrites.ts:8-10`, `storageManager.ts:240-242` | **No.** A foreign write *"arrives by broadcast with no ordering against a local read"* (`windowLock.ts:17-20`, the finding that moved the window lock off the memento). B could allow a signature the lock already forbids. The #439 look also ends in `StorageManager.touch` (`:245-248`), which moves an account's change token; a lock is not a profile change |
| A file under `globalStorageUri` | `windowLock.ts`, `bridgeBoard.ts`, `bridgeOptIns.ts:60-64`, `cliEndpoint.ts` | **Yes.** The folder is the primitive the window lock and the bridge board rest on. A synchronous read that starts after the writer's rename returned sees the new bytes, with no message to wait for, so the gate itself can be the reader |

Not verified here: VS Code's own code for the memento broadcast (it could not be fetched in this session). The rejection
rests on the repository's own recorded finding, not on that code.

**The stamp.** One file, `<globalStorage>/lock-signal/stamp`, holding one random id (a UUID) and nothing else: no time, no
pid, nothing to parse, nothing to trust, nothing to show. **The signal is: what is read differs from what this window
last saw or wrote** — the bytes and, on POSIX, the file's inode and change time (Change 12). No clock of the window is
compared, so a clock that jumps cannot make or hide a signal.

New module `lockSignal.ts`, no `vscode`, the file system as a port (like `LockFs` and `BoardFs`):

- at construction it reads the stamp once and remembers it: whatever is there is *seen*, never a signal (C5);
- **publish**: mint a new id and change the stamp by the first step that works — a draft (new, a random name, `0600`)
  renamed over it (`replaceFile.ts`, shared with `bridgeOptIns.ts`); that again; the stamp written over in place; the
  stamp removed. What is left is read back and remembered as seen. The folder is `0700`. Only when every step fails
  is the failure thrown, with every reason, and *seen* does not move; a draft that could not be removed is said
  beside it (only `ENOENT` is no failure there);
- **look**: read at most 128 bytes, synchronously, never through a link and never waiting on a FIFO; only a regular
  file is a stamp. The same: *no*. Another: *locked*, and it is remembered. A stamp that was seen and is gone:
  *locked* once, then *unreadable* until one is written again (the next lock in any window). Never there and not
  there: *no*. Any other error: *unreadable* (§4.6).

### 4.2 Out: every lock publishes, from the one event every lock fires

`connectAgentToLock` (`sshAgentWiring.ts:48-53`) keeps its one `onDidLock` subscription and does two things in this
order: `endAllWindows('the vaults were locked')`, then publish. So the three roads of §1 are covered without naming them,
the local windows end even when the publish fails, and the positions in `context.subscriptions` that tests rely on
(`sshAgentWiring.ts:116`) do not move. `lock()` fires its listeners synchronously and `lockNow` speaks only after
`lock()` returned (`lockNow.ts:34-35`): when the person reads *"Vaults locked"*, the stamp is changed, or an error says
it is not and what to do (C4, `othersNotToldError`).

### 4.3 In: the holder of the book is the reader

`SigningWindows` (`sshAgentWindows.ts`) gets one more port, *was the vault locked elsewhere?*. **Every read of the book —
`current`, `live`, `loginHolders` — asks it first**, and on *locked* replaces the book with `endAllWindows(book)` through
its own `set` (`:58-65`), then tells the manager, which writes the log line and the notice (*unreadable*: §4.6). The
manager cannot reach the book except through the holder, so every decision of the gate is covered by construction and
not by remembering:

| Decision | Reads the book at | Covered today by the #439 look? |
|---|---|---|
| a window covers this request, at arrival | `sshAgentManager.ts:508` | yes (`:525`) |
| a window an earlier turn opened covers a request that waited | `:508` through `:641-663` | **no** — this path has no look |
| the ticket of a prompt | `:567` | no |
| the grant | `:732` | yes (`:710`) |
| the key's row | `:381` | no |

The second row is why the look goes into the holder and is not added beside `lookElsewhere`: a call site added later
would be a site to forget. The manager's port is a field the wiring assigns, like `lookElsewhere` (`:130`); unwired it
answers *no*, because the manager's own tests build it bare and open windows — the guarantee is pinned through
`wireSshAgent` (X1, X16), the only way production builds a manager.

**The second look, the last check.** A request a window covers is answered *yes* by `confirm`, and the server signs
after its `await` (`sshAgentServer.ts:236-246`). Between that read and the signature another window can publish its lock
and return. So the server asks once more as the last thing before the signature: a new option, *still allowed?*,
called after the key check of `:243` and before `signed`. The holder remembers, per request, the lock epoch of the book
that covered it, and answers *no* when a fresh read of the book — a second look at the stamp — shows another epoch: the
request is refused (*REFUSED a signature with "name" — the vault was locked before the signature was made*). A request a
person answered is not such a request: its one signature stays allowed (C2). **A request that has not passed the last
check when the lock is published is refused; one that has already passed it may still complete.** Nothing of B runs
between the check and the signature, but A is another process and can publish in that gap; no time is promised for
it. A lock inside one window never interrupted a signature already being made either.

**The timer.** While the book holds a window the holder also looks every `LOCK_LOOK_MS` = 2 s (unref'd, armed and cleared
by the same `arm()` as the expiry timer, `:94-97`; it reads no clock, so the gate's clock-read accounting is untouched).
It exists for the row, the log and the notice only: no signature depends on it.

**Cost.** One open, one read of at most 128 bytes and one close of a local file per read of the book: one for a signature a
window covers, at most four for a prompted grant, one per served key row in a repaint, one per 2 s while a window is open.
The tests bound the COUNT through the port, never the time.

### 4.4 What the other window does and says

The holder replaces its book by the rule a local lock uses (`allowWindows.endAllWindows`) and tells the manager's voice
the reason, *"the vaults were locked in another VS Code window"*: the same rule, so the same meaning as a local lock (C2). The log line *every signing window ended: …* is written when a key
is loaded, as today. When at least one live window was ended the person is told once, with no button: *"The vault was
locked in another VS Code window, so the signing windows of {n} key(s) in this window were ended."* (Q6). A window with
nothing open says nothing.

```mermaid
sequenceDiagram
    participant P as Person
    participant A as Window A (VaultKeys, wiring)
    participant F as lock-signal/stamp
    participant B as Window B (SigningWindows)
    participant S as ssh in B
    P->>A: Lock Vaults (or idle, or deactivation)
    A->>A: lock(): onDidLock → endAllWindows (A's windows end)
    A->>F: publish: draft, rename (synchronous)
    A-->>P: "Vaults locked" (or the warning of C4)
    S->>B: sign request
    B->>F: look (synchronous, before the decision)
    F-->>B: other bytes
    B->>B: endAllWindows(book): no window, lockEpoch + 1
    B-->>S: not covered → the prompt
    Note over B: with a window open and no request: the 2 s look does the same, and repaints the row
```

### 4.5 Latency

| What | Bound |
|---|---|
| A: `lock()` → the stamp on disk | inside the lock event, synchronous; before A's notice |
| B: a signature a window would have covered | a request whose look starts after the publish returned is not covered: B looks, then decides, with nothing of B in between |
| B: a request already covered when the lock is published | refused at the last check; one that has already passed the last check may still complete |
| B: an answer to a prompt that was open across the lock | the grant looks first (`:732`): a lock published before that look means no window |
| B: the row, the log line, the notice | `LOCK_LOOK_MS` (2 s) plus the timer's lateness, while a window is open; else at B's next prompt |

### 4.6 B is busy, asleep, closed, crashed, older, or cannot read

| B is | What happens |
|---|---|
| busy (its extension host is blocked) or asleep (the laptop slept, the process was stopped) | It answers no signature either. Whatever runs first afterwards — a request or the timer — looks before it decides. Nothing has to be delivered to B, so nothing can arrive late |
| showing a modal or the list of lengths | Its event loop is free. The answer is applied with the look in the same step: *allowed once, no window*, and the crossing notice says why |
| closed | The book was in memory and went with the window. At its next start the keys are loaded with no window, and the stamp found then is *seen* |
| crashed, or its extension host restarted | The same: no book survives a process. Its dead socket is removed by the existing purge |
| a window not reloaded since the update (an older build) | It neither publishes nor looks: for that window the old per-window behaviour holds. The CHANGELOG and the help say *reload every window after updating* (Q7) |
| of another VS Code profile, another VS Code build, or another OS user | Another storage folder: not reached. The texts say *"of this profile on this computer"* (Q4) |
| unable to read the stamp (not "no file": a permission or I/O error) | Fail closed (C6): every look that finds a window open ends every window, so a window granted in the episode is ended by the next read of the book, before any use. A look that finds nothing open changes nothing, so a repaint cannot start another repaint. Said once per episode in the log and as a warning naming the error; the first readable look ends the episode |

### 4.7 A lock in A while a window is being granted in B

The grant in B is one synchronous step: `settle` → `openWindow` → `grantWindow(this.windows.current, …)`
(`sshAgentManager.ts:700-733`); the look is inside `current`. A's publish is one rename. So exactly one of two orders holds:

- **the rename returned before B's read** — B sees it, the epoch moves, the ticket is fenced: this signature is allowed
  once and **no window opens**;
- **B read first** — the window opens. Every later read of the book looks first, so the window is **never used**: the
  next request asks, and the 2 s look clears the row.

A prompt SHOWN after the lock takes its ticket after the look, so its answer opens a window as usual: a person who
clicks *Allow for 10 minutes* after locking has decided that (the per-use prompt works while locked, #197 O3).
A third window started after the lock sees the stamp at start as *seen*; its first grant is not fenced.

### 4.8 No window ends on a false signal

| Not a signal | Why it cannot end a window |
|---|---|
| This window's own lock | Publish reads back what it left and remembers it as *seen*; the local lock already moved the epoch once, and no second move follows (X7) |
| The stamp found at start | Read and remembered at construction, before any ticket or grant can exist |
| The file read or scanned | Reading changes nothing that is compared. Touched, copied back or restored IS a signal on POSIX (Change 12, §4.9) |
| A draft | Another name, never read. A rename shows a reader the old stamp or the new one (G12f); half a stamp from the in-place step differs, so it is a lock, never "no" |
| A clock that jumped | No clock is read |
| Two windows locking at once | Each ended its own windows locally; whichever rename lands last, every other window sees *other bytes* once or twice, and both are true locks |

Unknown is not false: an unreadable stamp fails closed (§4.6).

### 4.9 Residuals, named

- **Accepted:** a request that has already passed the last check when the lock is published may still complete: A
  can publish between B's last check and B's signer. No cross-process lock is built for it and no time bound is
  claimed; a lock inside one window never stopped a signature already being made.
- A process that runs as the person: §2 (1). **The cost of closing it:** on POSIX a touch or a restore of the stamp
  ends the windows as a lock would, and the notice names a lock nobody made (fail closed, the security review's choice).
- A publish that could only REMOVE the stamp leaves no window of the profile a signing window until the next lock
  writes one; each says so once.
- A storage folder on a network or synced file system may not show a rename to the next read at once; the timer narrows
  that to 2 s, and the guarantee of §4.5 is stated for a local folder (the extension host is local: `extensionKind` is
  `ui`, `package.json:49-50`).
- An older window (§4.6), until it is reloaded.

### 4.10 Growth budget

| Thing | Size | Who retires it | Interrupted |
|---|---|---|---|
| `lock-signal/stamp` | 36 bytes, one file per profile, replaced by every lock | kept forever, 36 bytes | a killed writer leaves the old stamp: no signal was sent, and that window is gone with its lock |
| `lock-signal/stamp.<pid>.<random>.tmp` | 36 bytes, one per publish under way | the rename; on failure the writer removes it, or says in the agent log that it could not | a draft older than 60 s is removed when a window starts (one listing of a folder that holds two files) |
| the look timer | one per window, only while a signing window is open | cleared by `arm()` with the last window and by `dispose()` | dies with the process |

## 5. Build order

1. **S1 — the signal.** `lockSignal.ts`, its port and the node adapter, the shared synchronous replace helper. Tests G1–G13.
2. **S2 — the holder reads it.** The port in `SigningWindows`, the timer, the manager's reason, log line and notice. Tests
   K1–K6. The scan (K5) is written first: its first failure is the work list.
3. **S3 — the wiring and the two-window rig.** `connectAgentToLock` publishes; the warning of C4. Tests X1–X16.
4. **S4 — the texts.** The prompt, the notices, `package.json`, the README, the help in five languages. Tests of §6.4.
5. **S5 — the real tools and the documents.** The itest section with a second process, the `research/` documents, the
   CHANGELOG, the owner's hand check.

Each story is red first: the tests below are written and watched failing before its code.

## 6. Tests — red first

### 6.1 The signal — `lockSignal.test.ts` (a fake port; G11–G13 on the real file system, in an `ownedDir`)

| # | Says | Red today because |
|---|---|---|
| G1 | the stamp found at construction is not a signal | the module does not exist (G1–G13) |
| G2 | another window's publish is *locked* at the next look, once; the look after it is *no* | |
| G3 | a window's own publish is never a signal to itself | |
| G4 | two publishes before one look are one signal | |
| G5 | the same bytes written again are no signal | |
| G6 | a seen stamp that is gone is *locked* once; a stamp never there and still not there is *no* | |
| G7 | a read error that is not "no file" is *unreadable*; the bytes seen before are kept, so a stamp that reads the same afterwards is no new signal | |
| G8 | the look asks the port for at most 128 bytes, whatever the file's size | |
| G9 | a publish that fails throws, and *seen* does not move: another window's later publish is still seen | |
| G10 | every publish mints a new id | |
| G11 | REAL files: two signals over one folder — a publish by one is seen by the other's very next look, with no wait and no timer | the effect is observed on a real file system, not assumed |
| G12 | REAL files: 200 publishes with a look after each step of the port — every look reads a whole id; no draft is left; POSIX: folder `0700`, file `0600` | |
| G13 | a draft older than 60 s is removed at start; a fresh one is left | |

### 6.2 The holder of the book — `sshAgentWindows.test.ts`

| # | Says | Red today because |
|---|---|---|
| K1 | `current` after a signal: no window, `lockEpoch + 1`, `changed` told once | `SigningWindows` has no such port (K1–K6) |
| K2 | `live` and `loginHolders` the same | |
| K3 | with no signal the SAME book object comes back, `changed` is not told, no clock is read | |
| K4 | a window open and a signal with no reader: the book is replaced within `LOCK_LOOK_MS` (mock timers); with no window open no look timer is armed; a tick that finds nothing reads no clock | |
| K5 | THE SCAN, over the syntax tree: the holder's private book is read only in the listed places (the looking read, `set`, `arm`), each named by its function; its companion plants a direct read and must see it | no scan exists; its first run lists the readers |
| K6 | one port call per read of the book; an *unreadable* look with nothing open replaces nothing and tells nobody | |

### 6.3 Two windows — `sshAgentLockElsewhere.test.ts`, on the cross-window rig

**The rig.** Today `unloadRig.ts` has one agent, a lock stub (`NO_LOCK`, `:222-227`) and a second window that is only a
second storage (`otherWindow`, `:258`). This plan widens it — no second rig: `rig()` takes the shared memento, keychain and
storage folder, and a real `VaultKeys` per window as `vaultKeysLock.test.ts:43-92` builds one; a helper returns windows A, B
(and C on demand), each wired by `wireSshAgent`, over one `ownedDir` on the real file system. The stamp is therefore a real
file, which is what production has; the rig's memento (one shared `Map`, `twoWindowsWorld.ts:25-57`) plays no part in the
signal. Both managers live in one process there, so the rig's fake server stays; the real socket is S5's.

| # | Says | Red today because |
|---|---|---|
| X1 | B has a 10-minute window; A locks; B's next signature ASKS; B's log says *every signing window ended: the vaults were locked in another VS Code window* | it signs without asking |
| X2 | the same for a login window; afterwards B's vault is still unlocked and *Allow longer…* is still offered (C2, Q2) | it signs without asking |
| X3 | a prompt open in B across A's lock, answered *Allow for 10 minutes*: signed once, no window, the crossing notice and its log line | a window opens |
| X3b | the same through *Allow longer…* and a pick of 4 hours | a login window opens |
| X4 | in B a request WAITS behind an open prompt; that prompt is answered *Allow for 10 minutes*, then A locks before the waiter's turn: the waiter is asked (the path `:641-663`) | the waiter signs without asking |
| X5 | each lock road in A ends B's window: `lockNow` as *Lock Vaults*, `lockNow` as the idle timer, `evictAndLock` | none reaches B |
| X6 | A locks while B has no window and no prompt: B says nothing; a prompt shown AFTER it and answered *Allow for 10 minutes* opens a window | green today; pins "no false fence" once S2 is in |
| X7 | A's own lock is one lock to A: a prompt shown in A after it and answered *Allow for 10 minutes* opens a window | green today; turns red if A reads its own stamp as foreign |
| X8 | a window C started after A's lock: its first *Allow for 10 minutes* opens a window | green today; pins "the stamp at start is seen" |
| X9 | with no signature asked, B's row is repainted and reads nothing within `LOCK_LOOK_MS` (mock timers); one notice naming 1 key; none when nothing was live | the row keeps *signs without asking until …* |
| X10 | in B the keys stay loaded, nothing is revoked, a prompt pause (#260) is not ended | green today; pins C2 |
| X11 | A cannot write the stamp: A's own windows still end, A warns once with the reason; B is unchanged | no publish and no warning exist |
| X12 | B cannot read the stamp: its windows end, one warning per episode; a window granted in the episode is never used (the next request asks); a repaint starts no second repaint; a readable look ends the episode | no look exists |
| X13 | B is disposed, then A locks: nothing throws, B says nothing, no timer is left | the timer does not exist |
| X14 | the race of §4.7, both orders, forced through a hook of the port: (a) rename before B's read → no window; (b) after → the window opens and the next request in B asks | (a) opens a window, (b) signs without asking |
| X15 | nothing these suites logged carries key material (the existing guard) | — |
| X17 | a request in B is covered; A's lock is completed right after B's first read (a hook of the port); the server's *still allowed?* says no and the log says why. A request answered *Allow once* across the same lock is still allowed | the option does not exist: the request signs |
| V1 | `sshAgentServer.test.ts`, the real server over a socket: *still allowed?* is asked after `confirm` and the key check, and its *no* answers `FAILURE` with the refusal line and no signature | the server never asks |
| X16 | `wireSshAgent` assigns the port and keeps the positions in `context.subscriptions`; with the assignment deleted X1 is red | the assignment does not exist |

### 6.4 The texts

| # | Says | Where |
|---|---|---|
| L18′ | the prompt says a lock *in any VS Code window of this profile* ends every window, and that *Ask for Every Use Again* ends this key's windows in this VS Code window | `sshAgentManager.test.ts:400`, `sshAgentManagerLonger.test.ts:484` (rewritten) |
| T-l | the list of lengths says *or until the vault locks in any VS Code window (idle auto-lock here: N min)* | `sshAgentTexts.test.ts:83-99`, `sshAgentManagerLonger.test.ts:76` |
| T-n | the three new sentences (B's notice with 1 and 2 keys, A's warning, the unreadable warning) and the reworded `fenced-lock` notice | `sshAgentTexts.test.ts` |
| R-c | a new scan in `sshAgentWords.test.ts` over the user-facing units it already reads: every English unit that says a vault lock ends SSH windows names the profile-wide scope (*any VS Code window* or *every … window of this profile*); its companion is fed each of today's sentences (the last row of §1) and must reject it | red on today's texts |
| H3 | `sshAgentHelp.test.ts`: in every language the articles `protection`, `ssh-agent` and `wsl-relay` name the profile-wide scope (one phrase per language, listed in the test) | red until each language is written |
| M | `manifest.test.ts`: the `autoLockMinutes` description names every VS Code window of this profile | red on `package.json:202` |

### 6.5 The real tools, and by hand

- **Itest** (`scripts/ssh-agent-itest.cjs`, a new section in its own module like `itestPromptBudget.cjs`): the parent is
  window B — the real manager, a real socket, real `ssh-keygen -Y sign`; a CHILD process is window A — a real `VaultKeys`
  wired the same way over the same storage folder (two managers in one process would share `keys/<pid>/agent.sock`).
  Sign with *Allow for 10 minutes*; sign again silently; the child locks; the third signature asks. Then a prompt left
  open across a second lock by the child, answered *Allow for 10 minutes*: the next signature asks.
  **The controlled race (two processes):** B's port is wrapped so that a covered request, right after its first read,
  runs the child to its end synchronously — the child locks and exits; the real `ssh-keygen` must then FAIL and B's
  log must carry the refusal line of the second look.
- **By hand, the owner** (two real windows of one profile; once on Windows, once on Linux or WSL): open a login window in
  B, *Lock Vaults* in A, see B's notice and B's row within a few seconds, `ssh` in B's terminal asks; the same with A
  locking by idle auto-lock (`autoLockMinutes` 1); the log of B. This is the only check of two real extension hosts.

## 7. Documents and help

**English source sentences** (button and command names stay English in every language, PROJECT rule 7):

| Where | New text |
|---|---|
| the prompt, `WINDOW_RISK` (`sshAgentTexts.ts:188-191`) | *…uses this key without asking. Locking the vault in any VS Code window of this profile ends every window; "Ask for Every Use Again" on the key's row ends this key's windows in this VS Code window.* |
| the list of lengths (`:114`) | *from your pick, about HH:MM, or until the vault locks in any VS Code window (idle auto-lock here: N min)* |
| auto-lock turned off (`:93`) | *…were ended — a long window needs idle auto-lock to end it.* |
| the `fenced-lock` notice (`:28`) | *The vault was locked, here or in another VS Code window, while you were choosing — this signature was allowed once; no window was opened.* |
| help `protection` (`helpEn.ts:28`) | *A lock — by hand or by auto-lock — also ends every SSH window opened with **Allow for 10 minutes** or **Allow longer…**, in this VS Code window and in every other window of the same VS Code profile on this computer.* |
| help `ssh-agent` (`:188`) | *Locking the vault in any VS Code window of this profile ends every window, in all of them. **Ask for Every Use Again** on the key's row ends that key's window in the VS Code window where you press it: …* (the rest of the sentence stays), plus one sentence: *After an update, reload every VS Code window: a window still running the older version neither tells the others nor hears them.* |
| help `wsl-relay` (`:212`) | *Locking the vault in any VS Code window of this profile ends every window.* |
| `package.json:202` | *A lock also ends every SSH signing window (…) in every VS Code window of this profile on this computer.* |
| `src_vs_code/README.md:41`, `:370`, `:372` | the same scope in each of the three sentences; `:372` keeps *Ask for Every Use Again* and auto-lock `0` |

**The five languages.** `helpEn.ts` is the source; `helpDe.ts`, `helpEs.ts`, `helpRu.ts`, `helpUk.ts` change the same
three articles at the same lines (28, 188, 212). H3 and R-c are red until all five are written.

**`research/`, in the same pull request as the code:** `module_extension.md` — the row *Every lock ends every window*
(`:6397`), the sentence *"a cross-window channel is the one #270 asks for"* in the #257 row (`:6398`), the layers diagram
(the `VK -.->|onDidLock| AGWIRE` edge at `:100` gains the stamp) and the cross-window section (`:554-592`) gains the third
user of the shared folder; `architecture.md:498`; `module_tests.md` (the L18 row at `:2310`, the new suites, the widened
rig); `PLAN_ssh_allow_longer_windows.md` §18. **CHANGELOG**, `[Unreleased]`, `### Changed`: what changed for a person, the
reload sentence, and the three limits of §4.9.

## 8. Open questions, each with the default the build uses

The build keeps each default in ONE named place (the last column), so an answer that differs changes one place.
No answer had arrived when the build ended: every row below is built at its default.

| # | Question | Default | Where it lives |
|---|---|---|---|
| Q1 | Which locks cross windows: every lock, or only a lock by hand? | **Every lock** — by hand, idle auto-lock, a corporate deactivation: one event, the issue's *"a lock anywhere"*, and the safe direction. Cost: an idle window's auto-lock ends the windows of a window in use, once per idle window (it is locked afterwards and does not repeat) | `connectAgentToLock` (`sshAgentWiring.ts`): the one listener publishes |
| Q2 | Does a lock in A also lock B's vault — its cached key, its open forms, its bridges? | **No.** #270 is about signing windows; closing B's forms because A went idle loses typed input. `lockSignal.ts` knows nothing of the agent, so a later plan can subscribe | `connectAgentToOtherWindows`: the signal's one reader is the agent |
| Q3 | Does *Ask for Every Use Again* cross windows too? | **No.** The row shows this window's window and the button ends what the row shows; the texts now say so. A new issue if wanted | `SshAgentManager.endWindows` publishes nothing; `WINDOW_RISK` says it |
| Q4 | How do the texts name the scope? | *"every VS Code window of this profile on this computer"* in the help, the README and the setting; *"any VS Code window of this profile"* in the prompt; the shorter *"any VS Code window"* in the list (§7) | `LOCK_REACH`, `LOCK_REACH_OF_PROFILE` (`sshAgentTexts.ts`); the static files are held by R-c, H3, M |
| Q5 | A window that cannot READ the signal: fail closed, or keep today's per-window behaviour with a warning? | **Fail closed**: no window is kept, said once per episode | `SigningWindows.endedElsewhere` |
| Q6 | Is the person told in B when its windows ended by a lock elsewhere? | **Yes**, one information message per lock, only when a live window was ended; the log line whenever a key is loaded | `SshAgentVoice.endedElsewhere` |
| Q7 | A window still on the older build | **Say it** (CHANGELOG, help); no detection of older windows | the CHANGELOG entry; the reload sentence of the `ssh-agent` article (H3b) |
| Q8 | `LOCK_LOOK_MS` | **2 s** (the bridge board reads every 4 s, `bridgeBoard.ts:32`; this decides only how late a row is) | `LOCK_LOOK_MS` (`sshAgentWindows.ts`), pinned by K4c |

## 9. Boundaries

| Item | This plan | The other plan |
|---|---|---|
| [PLAN_ssh_allow_longer_windows.md](PLAN_ssh_allow_longer_windows.md) §18, the #270 row | builds it | implemented; its §18 row links here |
| [PLAN_ssh_certificate_logins.md](../todo/PLAN_ssh_certificate_logins.md) (#279) | does not touch the classifier or the claim | does not touch the holder, the wiring or the lock; either order |
| [PLAN_consent_coverage_per_door.md](../todo/PLAN_consent_coverage_per_door.md) and the broker's 12-hour consent stamp (`mcpConsentPolicy.ts:31`, `:153`) | does not touch it: that stamp is persisted, already shared by every window, and no lock ends it | unchanged |
| [PLAN_node_writes_refuse_stale_base.md](../todo/PLAN_node_writes_refuse_stale_base.md) | reads no memento for the signal | the memento's staleness stays its subject |
| #271 (a forwarded agent), #259 | not built; named in §2 as who can reach the socket | their own issues |

## 10. Definition of Done

- [x] Every test of §6 was watched failing first or broken on purpose afterwards (`## Changes`, the last paragraph), and
      passes. X6, X7, X8, X10 and X13 were green before the code, as §6.3 says.
- [x] `npm run typecheck`, `npm run lint` and `npm test` in `src_vs_code` are green (2026-12-06, WSL2: 9330 tests, 9285
      pass, 45 skipped, 0 fail, under a 4 GB memory cap); `npm run itest:ssh-agent` passed with section 12 on Linux, the
      `sshd` sections skipped (no `sshd` here). **Not run on Windows.**
- [x] K5's scan lists every direct touch of the book (nine sites) and its companion finds planted ones.
- [x] The five help languages, the README, `package.json`, the CHANGELOG and the `research/` documents of §7 are changed
      on the same branch, and R-c passes over all of them.
- [ ] The owner's hand check of §6.5 is done on Windows and on Linux or WSL — **owed, both**.
- [ ] The `coai` gate: `review_plan` advanced before S1 (one reviewer answered, codex; two findings, both accepted and
      built); `review_code` passed on 74215341 (four findings, all accepted: Changes 1, 10, 11 and the re-review).
      The security review (the coordinating session's): no High; 2 Medium, 4 Low, all built (Changes 12–13).
- [ ] The open questions of §8 were put to the owner by the coordinating session; **no answer yet** — the build stands at
      the defaults.
- [x] This plan and its stories document are in `research/` with their deviations, and
      `node .agents/conventions/tools/plan-lifecycle.mjs` passes.
- [ ] **The release.** The change ships in the next extension release, cut by the session after the merge and batched
      with the other fixes merged by then (`task-lifecycle.md` §3; the tag `extension-vX.Y.Z` through the release pull
      request, `package.json` and `package-lock.json` both carrying the version). Its check: the new run of
      `release.yml` for that tag is green, `git merge-base --is-ancestor <merge commit> extension-vX.Y.Z` says the
      change is in it, the GitHub release `extension-vX.Y.Z` exists with its `.vsix`, and the Marketplace shows that
      version. Until then the summary says "merged, not released".

## Changes

Before approval (the coai plan gate on a92c336d, codex only): the second look of §4.3 and the release box of §10.
The build's deviations, one line each; none changes a default of §8 (11 and 12 change §3):

1. **The stories document was written after the build**, as its record, not before it: [PLAN_lock_ends_every_window_E1.md](PLAN_lock_ends_every_window_E1.md).
2. **A window that could not read the stamp when it started treats the first stamp it can read as a lock** (G7c). §4.1 did not say; this is Q5's direction.
3. **The rig is `src/test/vaultLockRig.ts`**, taken out of `vaultKeysLock.test.ts`; `unloadRig.ts` was not widened (§6.3). Two rigs are two module graphs (`world()` evicts the graph) over one real folder; the shared memento and keychain of §6.3 play no part and are not shared.
4. **M is in `sshAgentWords.test.ts`**, beside R-c, not in `manifest.test.ts` (§6.4).
5. **The itest's controlled race wraps the holder's `covering`, not the port** (§6.5): the row and the timer ask the port too, so "the request's first read" is exact only there.
6. **`sshAgentWorld.ts` files a plain warning under `w.warnings`**; before, it landed in `w.dialogs` and took a prompt's answer.
7. **Tests beyond §6:** G7b, G7c, G12b–d, K3b, K4b, K4c, K7, K7b, V1b, X10b, X18 (the second look inside ONE window), H3b (the reload sentence), "R-c reads something", "R-c's patterns see every old sentence".
8. **Not built: a retry of the rename** — superseded by 12. Windows is still not measured.
9. **Q4's row said the list uses the prompt's phrase**; §7 and the build use the shorter *any VS Code window* there. The row was corrected.

10. **A draft a failed write could not remove is said** (the code gate): `replaceFileSync` reports it beside the write's own error, which stays the caller's; only `ENOENT` is ignored. §4.1 and §4.10 said "the writer removes it".
11. **C1 is narrower** (the code gate): no time is promised. Every "one synchronous step" and "well under a millisecond" is gone from §3, §4.3, §4.5, §4.9, the code comments, the module document and the CHANGELOG. The help in five languages promised no timing and is unchanged.
- re-reviewed 2026-12-06

**The re-review** read every section against the code for lines 1–11. It found, and fixed here: §2 named the auto-lock
default as 60 (it is 720, `autoLockSetting.ts:14`); §4.4 named the manager's `endAllWindows` where the holder applies
the book's rule itself. **Did the plan get smaller?** In one place: C1's promise (line 11). Nothing of §3–§7 was cut.

12. **A publish that fails no longer fails open, and bytes put back hide no lock** (the security review, Medium 1–2): §2, C4, C5, §4.1, §4.2 and §4.8–§4.10 say how; the cost is §4.9.
13. **Hardening that changes no promise** (Low 3–6): how the stamp is opened and the draft made, an approval object for the last check instead of the request's buffer, K5 by site, G12f, the scan of the road to `crypto.sign` — S6 of the stories document, which also says what §6's rows G5, G6, G9, X11, K5 and V1 say now.
- re-reviewed 2026-12-06

**The second re-review** (lines 12–13) fixed: C5 and §4.8 still promised that a touched stamp is no signal.
**Smaller?** No; C5 lost that one promise.

What each story proved, and each test watched red: the stories document.

## Epics

### E1 — the lock signal, end to end

- **Goal.** C1–C6 of §3 hold, the texts say so in five languages, and two real processes show it.
- **Scope.** Stories S1–S5 of §5; the tests of §6; the documents of §7. One pull request per story is allowed; the texts
  (S4) do not merge before S3, so no released text promises what no build does.
- **Depends on.** Nothing unmerged: #257 and #439 are on `main`.
- **Done when.** The Definition of Done of §10 is ticked.
- **Cornerstones.** **S1** — what counts as a signal (§4.1, §4.8): a wrong rule here is a window that survives a lock or a
  window that ends for nothing, in every window at once. **S2** — the holder is the reader (§4.3): the claim "no window is
  honoured without a look" rests on it and on K5.
- **Stories document.** [PLAN_lock_ends_every_window_E1.md](PLAN_lock_ends_every_window_E1.md), written after the build (Changes 1).
