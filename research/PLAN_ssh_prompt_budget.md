# PLAN — the SSH agent pauses a key's prompts after six in ten minutes, so prompt after prompt cannot wear a person down

> Status: **IMPLEMENTED 2026-12-05 on `feat/ssh-prompt-budget`, not released** (approved the same day by the coai plan
> round, three findings accepted and folded in: D5, D7, §7 S6). Deviations: `## Changes` (S0 not re-measured; B15b checks
> the gate, not the time; the coai code round's two findings, Changes 7 and 8: an immutable budget, and *Resume SSH Agent
> Prompts* in the Command Palette and on a paused key's row). Owed: the owner's hand check after the release (§13). Scope: `src_vs_code` — one new pure module (`sshPromptBudget.ts`), one new `vscode` module carved out of the manager (`sshAgentVoice.ts`), `sshAgentManager.ts`,
> `sshAgentTexts.ts`, the five `help*.ts`, their tests, `scripts/ssh-agent-itest.cjs` (+ one helper), `src_vs_code/README.md`, `CHANGELOG.md`,
> `research/module_extension.md`, `research/module_tests.md`.

Issue: [#260](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/260), found while planning #197
([PLAN_ssh_allow_longer_windows.md](PLAN_ssh_allow_longer_windows.md) §3 and §13, where it was deferred).
Extension only; no format, contract, setting, command or server change.

## 1. The symptom

Any process that reaches a window's SSH agent — a terminal, a script, an AI agent, WSL through the relay, a host the
agent was forwarded to — can send signing request after signing request for a loaded key, and every one that no allow
window covers opens the consent modal. #197 capped the PILE-UP: one modal per key, at most three requests waiting, the
rest refused at once (`consentTurns.ts:177-190`, `maxWaiting = 3` at `:347`, `MAX_RETAINED = 32` at `:44`). Nothing caps
the SEQUENCE: a request, a modal, an answer, the next request, the next modal — for as long as the process likes. The
twentieth identical dialog is the one somebody answers *Allow for 10 minutes* or *Allow longer… 12 hours* just to make it
stop, and from then on the process signs silently (the attack the MFA world calls push fatigue).

The broker already has the rule for its own tokenless route: `aliasThrottle.ts:50-60` admits five DIALOGS SHOWN per
sliding minute (`MAX_PROMPTS`, `WINDOW_MS`), stamped by the gate at the moment it shows one (`:406-421`), with the
reasoning at `:3-21`. The SSH agent has no such rule.

## 2. What the code does today (read 2026-12-05 on `origin/main` caeaeb44)

- `SshAgentManager.confirm` (`sshAgentManager.ts:504-532`): reads the arrival before any `await`; a request an open
  window covers signs at once (`:518-522`) and never queues; otherwise `turns.take(entityId, signal, work, before, queued)`.
- `ConsentTurns.withoutPrompt` (`consentTurns.ts:470-476`): at a turn's start `before(waited)` is asked FIRST — the
  manager's `beforePrompt` (`sshAgentManager.ts:620-632`: same generation? covered now?) — then the time floor
  (`too-late`); only then `work`, the manager's `turnStarted` (`:545-555`), which shows the modal (`askSigning`, `:549`).
- *Allow longer…* is the SAME turn's second step (`longer`, `:573-586`; the list runs in `whileClosable`,
  `consentTurns.ts:270-277`, #280).
- A refusal reaches the client as `SSH_AGENT_FAILURE` — the same wire answer as *Deny* — and the server writes its own
  per-request line `REFUSED a signature with "<name>"` (`sshAgentServer.ts:238`), which predates #197 and already
  comes once per refused request for `full`.
- **The manager is at 799 of the 800 lines** `eslint.config.mjs:30` allows (complexity ≤ 4 at `:32`, functions ≤ 50
  lines at `:31`). Any line added to it must be paid for by a line moved out (§5.3).
- The test rig's `showInformationMessage` stub records the text and ignores buttons (`test/sshAgentWorld.ts:300-303`).

## 3. Decisions, each with its reason

### D1 · The unit: per KEY (the entity id), not per window and not per requesting process

What the agent can know about a request is the key it names. It cannot know the process: Node exposes neither
`SO_PEERCRED` on a unix socket nor `GetNamedPipeClientProcessId` on a pipe, and every request from WSL arrives through
the one relay process; it cannot tell a forwarded request from a local one either (#271, open). A per-window budget
would let a runaway client of one key (an IDE fetching with the GitHub key) silence an honest prompt of another (a login
with the prod key) — refusing the person for somebody else's noise. Per key is also what the issue asks and what every
other SSH-agent rule is keyed by (the turn, the window book). The cost, stated: a process that rotates over N loaded keys
gets N budgets; each modal names its key, and N is small (§9 Q3).

### D2 · The number and the window: 6 prompts per key in a sliding 10 minutes

What real use asks, one signature per SSH connection (OpenSSH asks the server whether a key would be accepted first and
asks the agent to sign only for the key it was told it may use; checked in S0):

| Real use | Signature requests |
|---|---|
| `git push` / `git fetch` / `git pull` over SSH | 1 login each |
| `git commit -S` with an SSH signing key | 1 Git signature |
| commit + push — the "signs and authenticates in one go" *Allow for 10 minutes* was made for | 2 |
| `git fetch --all` over k remotes; `git submodule update` over k submodules | k (+1) |
| `git rebase` of k commits with `commit.gpgsign` | k |
| VS Code's `git.autofetch` (off by default; every 180 s when on) over r repositories | about 3.3·r per 10 minutes |

A busy person who answers *Allow once* every time — two commit-and-push cycles and a pull inside ten minutes — sees
five or six prompts. Every larger burst (a rebase, submodules, `--all`, an autofetch) is exactly what *Allow for 10
minutes* and *Allow longer…* exist for, and a request a window covers is never counted (D3). So **6** is the most a
person needs without opening a window, and the seventh uncovered request for one key inside ten minutes is the signal.

**10 minutes** is `ALLOW_WINDOW_MS` (`agentConsent.ts:64`), used by reference, not as a literal: the budget and the
answer that relieves it are then the same length, so the notice's advice — *answer Allow for 10 minutes* — covers any
honest burst that would have spent the budget, one for one. A test pins the equality.

Not the broker's 5 per minute (= 50 per ten minutes): that route has no window answer — every call mints its own grant
— so its budget must leave room for real work; here the relief already exists in the dialog, and the budget only has to
fit the person who declines it.

### D3 · What counts: a modal SHOWN, nothing else

Counted: the signing modal, once, when `turnStarted` is about to call `askSigning` — whatever its answer (*Allow once*,
*Deny*, *Allow for 10 minutes*, *Allow longer…*, Escape, no answer, an orphaned modal). The list *Allow longer…* opens is
the same prompt's second step and is not counted again.

Not counted: a request an open window covers (at arrival or after waiting — it never reaches a modal); a refusal of any
kind (`gone`, `full`, `orphaned`, `too-late`, the budget's own); a request `beforePrompt` answered. The broker's
precedent (`aliasThrottle.ts:39-45`: "the modal window counts DIALOGS RAISED … not calls admitted").

**No answer resets the count.** An answered prompt is the fatigue itself: if *Allow once* or *Deny* refreshed the
budget, a process whose prompts are answered would never meet it.

**An open window is not made worse.** The budget is asked only for a request no window covers, after the covered check,
on both roads (arrival `:518`, after waiting `:626`). It never shortens, ends or refuses inside a window, and covered
signatures stay silent and uncounted exactly as today. While a key's prompts are paused, a login its login window covers
still signs; a Git signature the window does not cover is refused quietly instead of prompting.

### D4 · Past the budget: refused quietly, one log line and one notice per PAUSE, never a modal

The seventh request that reaches its turn uncovered is refused without a prompt — the client gets the same answer as
*Deny* — and the key is **paused**. A pause is the episode:

- **Starts** at the first refusal for want of budget (not at the sixth prompt: if the sixth is answered *Allow for 10
  minutes*, the requests behind it are covered and nothing pauses).
- **While paused**, every uncovered request for the key is refused at its turn, with no modal, no new log reason line and
  no new notice.
- **Ends** at the first of: **Resume Prompts** pressed on the notice; the key **removed from the agent** (`unload`:
  *Remove from SSH Agent*, its entry deleted or trashed — so Remove then Add starts fresh); **10 minutes in which no
  request reached the budget check** (measured from the last refused request, so a process that keeps asking keeps the
  pause, and an honest one that stopped gets its prompts back by itself); a window reload (memory only).
- **Does NOT end** on an *Allow* answer (none can come while paused but the last admitted modal's, and that one is
  counted fatigue, D3), on a **lock** (idle auto-lock is not a person, and the per-use prompt works while locked, O3 of
  #197 — a lock that refreshed the budget would hand a flooding process six new prompts per auto-lock), on unlock, or on
  a re-serve of the same entity (a replaced key: the person's patience did not change with the bytes, and an agent's
  rotation must not be a way to refresh the budget).

When the pause ends, the count is empty again (after 10 quiet minutes every stamp has aged out anyway; Resume and
`unload` clear it).

Why a pause and not a plain sliding window: a sliding window re-admits one modal every time the oldest stamp ages out, so
a process that keeps asking gets six modals every ten minutes forever — prompt fatigue at a slower pace. The issue's
*"never another modal"* needs the pause. The price — an honest client that keeps asking (an autofetch every 3 minutes)
keeps the key paused until the person presses Resume Prompts — is stated in the notice (§9 Q2).

### D5 · What the person sees

**The notice** — once per pause, an information message (non-modal), with ONE button, **Resume Prompts**:

> "prod" showed 6 signing prompts in 10 minutes, so further requests for this key are refused without asking. Press
> Resume Prompts to be asked again — prompts also come back by themselves once nothing has asked for 10 minutes. For a
> burst of your own, answer Allow for 10 minutes.

(The numbers come from the constants; the key name goes through `displayText`, like every name the agent shows.)
**Each pause has an episode id** (a counter of the budget, never reused), and the notice's button carries the id of the
pause it was raised for: **Resume Prompts resumes only that pause, and only while it is still active.** A notice left
over from a pause that has since ended — by 10 quiet minutes (even before the next request has noticed), by an earlier
Resume, by Remove — does nothing to a later pause of the same key, and nothing to a key that was removed and added again
(coai plan round, finding 0). **Resume Prompts** on the active pause ends it and empties the count, counts as presence (`onUserPresent`, which the wiring makes
`vaultKeys.noteUserActivity()`, `sshAgentWiring.ts:111`) and writes a log line. A click after the key was removed, or
after the window closed, does nothing and says nothing. VS Code keeps the notice in the notification centre until it is
cleared, so the button stays reachable for the length of the pause; after that, Remove + Add is the documented road.

Not a new row token, row button or palette command: `agentCommands.ts` is at 798 lines, the row's
*Ask for Every Use Again* appears only while a window is open (`package.json:1611-1618`, `:signwindow`) and means
something else, and the notice carries the only button the episode needs.

### D6 · The log lines (`CredsForDevs: SSH Agent`)

| When | Line |
|---|---|
| the pause starts (once) | `"prod": 6 signing prompts in 10 minutes — further requests are refused without a prompt until Resume Prompts is pressed or nothing asks for 10 minutes (one line for this pause)` |
| Resume Prompts pressed | `"prod": prompts resume — Resume Prompts was pressed` |
| a pause found expired at the next request | `"prod": prompts resume — nothing asked for 10 minutes` |

Each refused request still gets the server's own `REFUSED a signature with "prod"` (`sshAgentServer.ts:238`), as `full`
does today; that line is not this plan's to change.

### D7 · With the waiting cap, the turn and the closable list

- **One check site: the start of the turn's work, `turnStarted`**, the last gate before the modal. By then
  `ConsentTurns` has asked `before` (`beforePrompt`: the same generation? a window covers it now?) and applied the time
  floor (`consentTurns.ts:470-476`), in that order — so a waiter that the previous prompt's *Allow for 10 minutes*
  covers is signed, not refused, and **a request that waited past the floor is refused `too-late` before the budget sees
  it: it never starts a pause, never raises a notice and never moves the quiet clock** (coai plan round, finding 1).
  Not also at arrival: a request that arrives while the sixth modal is on screen must wait to learn whether that answer
  covers it, and one road in is the rule (`common.one-road-in`).
- **The stamp** right after the check in `turnStarted`, immediately before `askSigning` — the moment a modal is really
  shown; one turn per key runs at a time, so nothing comes between the check and the stamp for the same key.
- **`consentTurns.ts` does not change.** A refusal by the budget is the work answering `false` at once, before any
  modal; the slot frees as soon as it settles, so the queue drains as fast as requests come; the waiting cap and
  `MAX_RETAINED` still bound it.
- **The orphaned modal and the closable list** are unchanged: an orphan's refusals happen at arrival and never reach the
  budget; the list is inside the counted turn.

### D8 · The clock

The manager's monotonic clock (`this.monotonic`, the one `ConsentTurns` and the window book use), so a wall clock set
back or forward moves no stamp and no pause. Where the monotonic clock stops during sleep, a pause lasts longer — the
refusing direction.

## 4. Threat model, in one table

| Who | Before | After |
|---|---|---|
| A local process looping requests on one key | a modal per request, sequentially, without end | 6 modals, then refused quietly until Resume, Remove or 10 quiet minutes |
| The same, rotating over N keys | as above, per key | 6·N modals, then quiet (§9 Q3) |
| A person doing a big burst with *Allow once* | a modal per signature | 6, then a notice telling them to answer *Allow for 10 minutes* or press Resume Prompts |
| A person with a window open | silent within the window | unchanged (D3) |

What the budget cannot do: stop a process from signing silently inside a window the person opened, or tell processes
apart (D1). It removes the cheap way to make the person open one.

## 5. Design

### 5.1 `sshPromptBudget.ts` (new, pure, no `vscode`)

```ts
export const SSH_PROMPT_BUDGET = 6;
export const SSH_BUDGET_WINDOW_MS = ALLOW_WINDOW_MS;            // D2: the same length as the relief
export type BudgetVerdict =
  | { readonly kind: 'ask'; readonly resumed: boolean }          // resumed: a pause ended by quiet just now (log D6)
  | { readonly kind: 'paused'; readonly first: boolean; readonly episode: number }; // first: the pause started now
export class PromptBudget {
  constructor(now: () => number);                                // monotonic
  check(entityId: string): BudgetVerdict;                        // never stamps
  shown(entityId: string): void;                                 // a modal is on screen: stamp
  resume(entityId: string, episode: number): boolean;            // the button: only that pause, only while still active
  forget(entityId: string): void;                                // unload
  clear(): void;                                                 // dispose
}
```

Per key: a `SlidingWindow(SSH_PROMPT_BUDGET, SSH_BUDGET_WINDOW_MS)` — **reused from `aliasThrottle.ts:91-144`**,
already exported, keeps at most `max` stamps and prunes with both bounds — plus `pausedAt: number | undefined` (the last
refused request). An entry with no stamp in the window and no pause is deleted at its next `check`.

### 5.2 `sshAgentManager.ts`

- a `PromptBudget` field built in the constructor from `this.monotonic`;
- `turnStarted`, first: `if (!this.withinBudget(arrival)) return false;` — `false` when paused (the D6 line and the D5
  notice when `first`), `true` otherwise (the resumed line when `resumed`), then `this.budget.shown(entityId)`
  immediately before `askSigning`. Complexity stays ≤ 4 by the extra method;
- `unload`: `this.budget.forget(entityId)`; `dispose`: `this.budget.clear()`;
- the button's handler, bound to the key AND the pause's episode: no-op after `dispose`, once the key is not loaded, or
  when `resume(entityId, episode)` answers `false`; otherwise `onUserPresent()` and the D6 line.

### 5.3 Paying for the lines — `sshAgentVoice.ts` (new, `vscode`)

The manager's log and its messages to the person move into one small class, `SshAgentVoice`: the output channel,
`log(message)` (today `:760-766`, its contract unchanged: one line per call through `withoutControlChars`, nothing and no
new channel after `close()`), `tell(text)` (`:675-679`), `noteUnknown` (`:451-455`), the covered line (`:682-684`), and
the new `offer(text, button): Promise<boolean>` the notice needs. The manager keeps one `voice` field and calls it.
That moves about 30 lines out against about 15 the feature adds: **the manager ends at or below 790 lines** (a check in
the DoD), leaving room for review fixes. This is step S1, a pure move with the whole suite green before and after and no
test changed — `sshAgentManagerLog.test.ts` is the proof (the stub loader evicts the whole module graph,
`test/vscodeStub.ts:55`, so the new module gets the same `vscode` stub).

### 5.4 `sshAgentTexts.ts`

`RESUME_PROMPTS = 'Resume Prompts'`, `budgetPausedNotice(name)`, `budgetPausedLine(name)`, `promptsResumedLine(name,
why: 'pressed' | 'quiet')` — the D5/D6 texts, numbers from the constants, names through `displayText` (notice) and the
log's own `withoutControlChars` (lines).

## 6. Build order — every story RED first

| # | Story | Done when |
|---|---|---|
| S0 | **Measure** what one `git push`, `git fetch`, `git commit -S` and a fetch over two remotes ask of the agent, with the itest rig's user-mode `sshd` (`scripts/ssh-agent-itest.cjs`) and a counting agent; record the counts in this plan | the D2 table is confirmed, or a `## Changes` line revises the number |
| S1 | `SshAgentVoice` carved out (§5.3), no behaviour change | whole suite green before and after, no test edited; manager ≤ 775 lines |
| S2 | `PromptBudget` (§5.1) with P1–P10 | P1–P10 watched failing, then green |
| S3 | the texts (§5.4) with T1–T3 | red, then green |
| S4 | the manager wiring (§5.2) and the rig's buttons (§7) with B1–B12 | red, then green; manager ≤ 790 lines |
| S5 | help ×5, `src_vs_code/README.md`, `CHANGELOG.md`, `module_extension.md` with H1 | H1 red, then green; the Mermaid diagram renders |
| S6 | **the real flow, before any release** (coai plan round, finding 2): a new section of `scripts/ssh-agent-itest.cjs` — the REAL manager, a real `ssh-keygen -Y sign` per request, as section 6 does — sends 7 requests answered *Allow once*: six dialogs and six signatures, the seventh refused (non-zero exit) with no dialog, one notice with **Resume Prompts**; the notice's button is pressed (the stub answers it); the next request raises a dialog and, answered once, signs. Documented in `research/module_tests.md` | `npm run itest:ssh-agent` passes; the section is watched failing first (before S4, the seventh request raises a dialog) |

## 7. Tests — the red-first list

**`test/sshPromptBudget.test.ts`** (new, pure, injected clock):

| # | Scenario |
|---|---|
| P1 | 6 `shown` inside 10 min → the next `check` is `paused`, `first: true` |
| P2 | further `check`s while paused → `paused`, `first: false` |
| P3 | 5 shown → `ask` (the sixth prompt is allowed) |
| P4 | sliding: 6 shown, the oldest 10 min + 1 ms old, no pause yet → `ask` |
| P5 | paused, then 10 min with no `check` → `ask` with `resumed: true`, count empty; the next pause is `first: true` again |
| P6 | a refusal moves the quiet clock: paused at t, refused at t+9 min → still paused at t+11 min; `ask` at t+19 min + 1 ms |
| P7 | `resume` ends the pause and empties the count: six more prompts before the next pause; `resume` on a key with nothing held answers `false` |
| P8 | `forget` and `clear` drop everything; a forgotten key starts fresh |
| P9 | keys are independent: key A paused, key B asks |
| P10 | growth: one key holds at most `SSH_PROMPT_BUDGET` stamps whatever the request rate; an idle entry is deleted; `SSH_BUDGET_WINDOW_MS === ALLOW_WINDOW_MS` |
| P11 | episodes: each pause has its own id; `resume` with the id of a pause that ended (quiet — also before any `check` saw it end —, an earlier resume, `forget`) answers `false` and changes nothing: the later pause stays, its count stays |

**`test/sshAgentManagerBudget.test.ts`** (new; through the real manager and the stub server, as
`sshAgentManagerTurns.test.ts`; the rig's `showInformationMessage` stub learns to record buttons and answer from a
queue, `w.infoButtons` / `w.infoAnswers`):

| # | Scenario |
|---|---|
| B1 | six requests answered *Allow once* (or *Deny*) → six modals; the seventh: no modal, refused, ONE budget line, ONE notice with **Resume Prompts** |
| B2 | the eighth and ninth: no modal, refused, no second line, no second notice |
| B3 | the sixth answered *Allow for 10 minutes* → the next twenty requests sign silently; no refusal, no notice, no line (a window is not made worse) |
| B4 | a login window open and the key paused: a login signs silently, a Git signature is refused without a modal |
| B5 | Resume Prompts pressed → the next request shows a modal; presence counted once; the resumed line |
| B6 | Resume Prompts pressed after Remove from SSH Agent, and after `dispose` → nothing happens, nothing is logged, nothing throws |
| B7 | Remove + Add → six prompts again (unload ends the pause) |
| B8 | a lock (and an unlock) do not end a pause; a re-serve of the same entity (a replaced key, #257) keeps it |
| B9 | three requests waiting behind the sixth modal: answered *Allow once* → each refused at its turn without a modal, one line, one notice; answered *Allow for 10 minutes* → each signed |
| B10 | counted once: a sixth prompt answered through *Allow longer…* + a length; an unanswered sixth modal that timed out (orphaned) |
| B11 | not counted: requests refused `full`, `orphaned`, `gone`, `too-late`, and requests covered at arrival — the budget is untouched after any number of them |
| B12 | quiet resume: paused, 10 minutes with no request on the injected monotonic clock → the next request shows a modal and the resumed line is written |
| B13 | a stale notice: pause 1's Resume Prompts pressed after pause 1 ended by 10 quiet minutes and pause 2 began → pause 2 holds (no modal), no resumed line, no presence |
| B14 | a stale notice across Remove + Add: pause 1's Resume Prompts pressed after Remove, Add and a new pause → the new pause holds |
| B15 | the floor before the budget: a waiter that waited past the floor, at the budget's limit (sixth modal on screen, then answered *Allow once*) → refused `too-late`, no pause, no notice, no budget line; during a pause → `too-late`, and the quiet clock is not moved (prompts come back 10 minutes after the last BUDGET refusal) |

**`test/sshAgentTexts.test.ts`** (extended): T1 the notice and the line carry the constants' numbers and
`RESUME_PROMPTS`; T2 a key name with a line break or control characters cannot start a second line in the notice or the
log line; T3 the notice says how prompts come back without the button.

**`test/sshAgentHelp.test.ts`** (extended): H1 the `ssh-agent` article names **Resume Prompts** (English in every
language, PROJECT rule 7) and both numbers, in all five languages, read from the constants.

## 8. Documents

- **Help, five languages** (`helpEn.ts` is the source; `helpDe/Es/Ru/Uk.ts` follow) — `ssh-agent`.`whatCanGoWrong`
  (`helpEn.ts:189`), after the sentence on prompts asked one at a time: *after six prompts for one key in ten minutes,
  further requests for that key are refused without asking and a notice says so; **Resume Prompts** on it brings the
  prompts back, as do ten minutes in which nothing asks or Remove and Add; a request an open window covers is never
  counted.*
- **`src_vs_code/README.md`** — the *A signature asks first* paragraph (`:364-370`): one sentence with the same content.
- **`CHANGELOG.md`** — `## [Unreleased]`, *Added*: the per-key prompt budget, the numbers, Resume Prompts.
- **`research/module_extension.md`** — §*The SSH agent*: a decision row *A prompt budget per key (#260)* (D1–D8 in
  short), the `before(waited)` step of the turn's sequence diagram gains *within the budget?*, and the module list names
  `sshPromptBudget.ts` and `sshAgentVoice.ts`.
- **`research/module_tests.md`** — the `ssh-agent-itest.cjs` row: the new section (S6), what it proves and what it does not.
- Root `README.md`: no change (it says only that the agent asks before it signs, still true).

## 9. The questions — decided by the question consultants (2026-12-05); the owner may still change them

| # | Question | Decided |
|---|---|---|
| Q1 | Is **6 per 10 minutes** the number, or should it leave more room (8)? | **6 per 10 minutes** — the consultants agreed with D2's table: the person who declines every window needs at most that many |
| Q2 | Should a pause hold while requests keep coming (an honest autofetch then needs **Resume Prompts**), or end 10 minutes after it began whatever happens (a flooding process then gets six modals every ten minutes)? | **hold** — every refused request restarts the 10 quiet minutes; the issue's "never another modal"; the notice says how to resume |
| Q3 | A ceiling across all keys of one window (against a process rotating over keys)? | **none** — one key's noise must not silence another key's prompt; keys loaded at once are few |

## 10. Growth budget

| Grows | Size at this plan's volumes | Retired by | Interrupted |
|---|---|---|---|
| `PromptBudget`'s map | one entry per key that prompted in the last 10 minutes or is paused: ≤ 6 numbers + 1 number each; 10 loaded keys ≈ 70 numbers | deleted when idle at its next check, on `unload`, on `dispose` | memory only; a window reload drops it (a fresh budget — the person's own act) |

No timer, no file, no setting.

## 11. Boundaries

Disjoint from every open plan in `todo/` (checked 2026-12-05: none touches `consentTurns.ts` or the manager's gate;
`PLAN_ssh_certificate_logins.md` changes only the classifier). #271 (forwarded requests) would refine D1 if it ever lands;
nothing here depends on it. The implemented #197, #257 and #280 records are not rewritten.

## 12. Not doing, and why

| Not doing | Why |
|---|---|
| A "last prompt before the pause" line in the modal | the modal is already long (the window-risk paragraph); the notice says what to do; revisit after the hand check |
| A row token or a palette command to resume — **reversed by Changes 8** (coai code round): both were built, outside `agentCommands.ts` | `agentCommands.ts` is at 798 lines; the notice's button and Remove + Add suffice (D5) |
| Changing the server's per-request REFUSED line | predates #197; one line per request already holds for `full` |
| Copying the broker's 5-per-minute rule | different route, different relief (D2) |

## 13. Delivery

An extension feature: a minor version, released by the `extension-v*` tag when the owner says so; nothing ships on merge.
**Owed by the owner after the release:** a hand check — seven *Allow once* answers to `ssh -T` in a terminal, the
notice appears once, *Resume Prompts* brings the prompt back.

## Changes

1. **S0 was not run as a new measurement (deviation).** No counting agent was built. D2's per-operation counts rest on what the
   itest already proves with the real tools: one `ssh` login is one dialog (sections 5 and 7, a real `sshd`), and one
   `ssh-keygen -Y sign`, which is what `git commit -S` runs, is one dialog (sections 4, 6 and 11). Git opens one `ssh` connection per
   remote it talks to. D2 stands at 6 per 10 minutes, as the consultants decided (§9). The owner's hand check after the
   release (§13) is the real-use confirmation.
2. **B15b checks which gate refused, not when (deviation from §7's wording).** During a pause no modal opens, so a waiter
   can only queue behind a refusal that settles in the same instant. The budget refusal and the floor refusal then happen
   at the same clock reading, and a test cannot tell them apart by time. B15b instead asserts the gate. The expired
   waiter gets the floor's *waited too long* line, never a silent budget refusal, which proves it never reached the budget
   and so could not restart the quiet minutes (P6 pins that only a request reaching the budget restarts them). B15
   (expired waiter at the limit) checks the order of the two lines.
3. **Tests added beyond §7.** B1b (Deny counts like any answer), B9b (three waiters behind a sixth modal answered *Allow for 10 minutes* all sign), B11a–B11d
   (covered, gone, behind an orphan, over the waiting cap: none counted). Each one pins a sentence of D3 or D7.
4. **`resumePrompts` checks the episode only.** §5.2 also named "the key is not loaded" and "disposed". `unload` forgets the
   key's budget, so a stale episode cannot match. `SshAgentVoice.offer` runs the press only while the window is open. Both
   are pinned by B6.
5. **The itest section is numbered 11** (after section 10, the pinned roads) and lives in `scripts/itestPromptBudget.cjs`.
   The main script is 792 lines.
6. **The notice is a prompt site (not in §8).** A message with a button is a site in the prompt-site ledger
   (`test/promptSiteLedger.ts`), so `SshAgentVoice.offer` is classed `detached` there, on the signing modal's roads (exec,
   terminal, rotate, run). It is not awaited and no follow-up flag can cover it. `promptSites.test.ts` counts 179 sites.
7. **The budget is an immutable value (coai code round, finding 0, accepted).** `PromptBudget` was a class over a mutable
   `SlidingWindow` and `Map`. It is now a value: every operation takes the monotonic time and returns a new budget, and
   `PromptBudget.EMPTY` is the start. A holder, `sshPromptPauses.ts` (`PromptPauses`), keeps the latest value and replaces it.
   It also took over `withinBudget` and `resumePrompts` from the manager (now 764 lines). Behaviour is unchanged and P1–P11 are
   unchanged through a test-side holder. P12 is new: no operation changes the value it was called on. Its teeth were shown
   by making the compiled `forget` delete in place, which failed it.
8. **A way back that outlives the notice (coai code round, finding 1, accepted).** This reverses §12's "no palette command".
   *Resume SSH Agent Prompts* (`sshPromptsCommand.ts`, registered in `wireSshAgent`, because `agentCommands.ts` is at 798 lines)
   is in the Command Palette: it resumes the one paused key, offers a pick among several, and says so when none is paused.
   It is also on a paused key's row (`:promptspaused`), and it ends the key's CURRENT pause. The row says *prompts paused*,
   and the pause notice names the command. The holder tells the row when a pause starts or ends, and one timer repaints the
   row when a pause ends by quiet. `treeDataProvider.ts` is exactly at 800 lines, after a two-line comment became one, and
   `entityContextValue` folds its PIN token into the line before it to stay at 50 lines.
   Red runs:
   - T4, H2 (all five languages), R1–R6, W1, the token, description and menu tests, and the coverage tests (no handler, no
     help, no README) failed first.
   - B16–B18 and W5 passed on their first run, because the manager methods were written before them.
   - The prompt-site ledger gained the command's pick (`person-only`); it counts 180 sites.

## Definition of Done

- [x] S0's counts recorded; D2 confirmed or changed by a `## Changes` line. (Confirmed from the itest's existing evidence, not a new measurement: Changes 1.)
- [x] Every test of §7 watched failing first; the summary quotes each failure and the pass.
- [x] `npm run typecheck`, `npm run lint` and `npm test` green in `src_vs_code`, at lowered priority.
- [x] `sshAgentManager.ts` ≤ 790 lines and no lint exception added.
- [x] Help in five languages, `src_vs_code/README.md`, `CHANGELOG.md`, `module_extension.md` updated; the diagram renders.
- [x] `npm run itest:ssh-agent` passes with S6's section, watched failing first; `research/module_tests.md` names it.
- [x] The coai plan round reached a verdict that advances before S1 (three findings, all accepted). The code round on the committed branch is the lead's, after this build;
      its verdicts and reviewer counts are reported there.
- [x] The plan promoted to `research/` with its deviations when it ships (`plan-lifecycle.mjs` green).
