# PLAN — a consent turn can be closable while its second step (the *Allow longer…* list) is up

> Status: **IMPLEMENTED, 2026-12-05** (branch `fix/closable-consent-turn`, #280; not yet released — see Delivery). Scope:
> `src_vs_code` — `consentTurns.ts`, `sshAgentManager.ts` (+3 lines, 789 of 800), their tests,
> `research/module_extension.md`, `CHANGELOG.md`. Issue #280, the follow-up that L5 of
> [PLAN_ssh_allow_longer_windows_E3.md](PLAN_ssh_allow_longer_windows_E3.md) (§2 "The list, the bound and the slot", §9)
> recorded. **Deviations:** the new `ConsentTurns` tests are a file of their own, `consentTurnsClosable.test.ts`
> (`consentTurns.test.ts` is 641 of 800 lines), and C24 became C24 (modal), C24b (list answered), C24c (list failed),
> C25 gained C25b (closes inside the grace), C26 became C26 (`clear()`), C26c (client gone) and C26b (a step on an ended
> turn). After the code gate and the judge's review: the docs say the abort CANCELS the list's token and the slot frees
> when its promise settles (VS Code's own close is not observed by a test), L5 runs on a frozen monotonic clock, and
> C25b also asserts a new request is not orphaned. The owner's hand check on the installed version is still owed
> (Delivery).

## Symptom

When the bound runs out (or the client goes away) while the *Allow longer…* list is open, a request already waiting for
that key is refused `orphaned` and the person is told *"A signing prompt for "prod" is still open from an earlier request
— answer or close it."* Both are false: the list is not an orphan, it is cancelled through its own token (the turn's
abort cancels it), and VS Code is asked to close it a moment later. Nothing is ever signed (it fails closed); the cost is a refused request that could have been asked, and a notice
that sends the person looking for a dialog that is not there. L5 pins today's behaviour
(`sshAgentManagerLongerTurns.test.ts:21`).

## Evidence

- `consentTurns.ts:250-257` — `OpenTurn.end()` decides the outcome, calls `slot.orphaned()` (line 254), and only then
  `controller.abort()`. `KeySlot.orphaned()` (`:181`) sets `orphan` and resolves every waiter `orphaned`;
  `refusalAtArrival` (`:149`) refuses every new request `orphaned` until `freed()` (`:197`).
- The orphan rule exists because VS Code cannot close a modal (class comment, `consentTurns.ts:7-13`): a second modal
  beside the open one would put two prompts for one key in front of a person who can close only one. A QuickPick CAN be
  closed: `pickLength` (`sshSignPrompt.ts:100-124`) cancels its `CancellationTokenSource` from the turn's abort signal,
  so the list is gone before the slot frees.
- `sshAgentManager.ts:530-538` (`turnStarted`: modal, then `longer`) and `:556-567` (`longer`: `pickLength(...)`) — the
  list is the same turn's second step; `ConsentTurns` cannot tell it from the modal. `refused` (`:637-641`) shows the
  notice for the `orphaned` kind.
- The `Work` type (`consentTurns.ts:57`) gives the work only its signal and the time left: it has no way to say "what
  is on screen now can be closed".

## Design

**One flag, owned by the open turn, set by the work only around a step that can be closed.**

1. `consentTurns.ts`: `Work<T>` gains a third parameter, `closing: Closing`, with one method
   `whileClosable<R>(step: () => Promise<R>): Promise<R>`. It sets the open turn's `closable` to `true` (only if the
   turn has not ended), runs `step`, and clears it in `finally` (a step that rejects clears it too). Existing works that
   take two parameters compile and behave as today; the flag is `false` by default, so **not declaring is orphaning**
   (fail-safe default).
2. `OpenTurn.end()` keeps its order — decide the outcome, `close()` the bound timer, then:
   - flag `false`: `slot.orphaned()` as today (modal, or any step that cannot be closed), then abort;
   - flag `true`: do NOT orphan; abort (which cancels the step's token, asking VS Code to close it), and arm a **close grace** timer of `CLOSE_GRACE_MS = 2_000`.
   The flag is read BEFORE `controller.abort()`: the abort runs the cancel listener synchronously and the step's
   `finally` clears the flag only later.
3. The slot frees as before, when `work` settles (`run`'s `finally` → `slot.freed()`), so waiters stay queued and the
   next turn starts after the list's promise settled; a new request arriving during the closing is queued behind it too (the
   slot is `working`, not `orphan`), not refused.
4. **The grace is the ceiling** (`reliability.md`: every wait has a ceiling). A list that ignores its token would hold
   every waiter for as long as it stays open, with no timer of its own. If `work` has not settled when the grace ends,
   `slot.orphaned()` runs then — today's behaviour, and the notice is true by then. `run`'s `finally` clears the grace
   timer (`close()` clears both timers), so a settled turn leaves none behind (C13's rule). Not `unref`'d, for the
   reason in `arm()`'s comment. Constructor gets a fourth optional parameter `closeGraceMs = CLOSE_GRACE_MS` so tests
   shrink it; the manager passes nothing.
5. `sshAgentManager.ts`: `turnStarted(arrival, turn, leftMs, closing)` passes `closing` to `longer`, which wraps only
   the list: `await closing.whileClosable(() => pickLength(...))`. The `work` lambda in `confirm` forwards the third
   argument. About +3 lines; the file is 786 of 800 (`max-lines`), so the doc comments on `longer` are shortened
   to pay for them, and `npm run lint` is part of the build order.

**Races and transitions.**

- *At the bound, list being opened:* `longer` calls `whileClosable` in the same synchronous run as `showQuickPick`; the
  modal's answer reaches it through microtasks only, so no timer can fire between "modal gone" and "flag set". If
  `end()` came first (it cannot be between those two points, only before the modal answer), the flag was `false`, so
  it orphaned as today; `longer`'s `turn.aborted` check then opens no list, `work` settles and the slot frees
  (existing behaviour, unchanged: the modal that was answered is gone, the notice for that one-tick orphan is the
  accepted L2 wording case of the E3 review).
- *Modal → list:* the flag is `false` for the whole modal, because `whileClosable` is called only after
  `await askSigning(...)` returned. A turn can never become closable while a modal is up: the only setter is
  `whileClosable`, and its only caller is the list. No second setter, no public field, no `closable(true)` call.
- *List already answered:* `pickLength` returns, `whileClosable`'s `finally` clears the flag in the same continuation,
  before `afterPick` runs. `afterPick` and the grant stay synchronous (R4); an `end()` after that finds `finish`
  already decided or flag `false`.
- *Pick and bound in the same tick:* one macrotask runs at a time — either the pick continuation runs first (the turn is
  answered, `end()` is a no-op) or `end()` runs first (abort, then the late pick reaches `afterPick` with
  `turn.aborted`, which is stale: nothing signs, the click is told — L20, unchanged).
- *Client goes away / `clear()`:* both call `end('gone')`/`cancelAll`, the same path; a closable list is aborted,
  nothing orphans, `clear()` frees the slots as before.

## What must stay true

- **Fail closed.** Nothing signs because of this: `end()` still decides the outcome (`timed-out`/`gone`) FIRST, the
  turn is aborted, and an answer that arrives after it is stale (`turn.aborted`) in `afterPick` — the code that
  guarantees it is not touched.
- **One prompt per key.** The waiter's turn starts only after `work` settled, i.e. after the list's promise settled; a modal is
  never shown beside an open list or beside an orphan. A list that does not close is orphaned at the grace.
- **The orphan notice still appears for a modal**, and for a list that ignores its token after the grace.
- A waiter keeps its own bound, measured from its arrival (`leftMs`); one that has less than `promptFloor` left when its
  turn comes is `too-late` as today.
- No new growth: one timer per closable end, cleared on settle or fired once.

## Build order (red first)

1. Tests in `consentTurns.test.ts` (C23-C26) and the rewritten L5 plus L5b, L5c in `sshAgentManagerLongerTurns.test.ts`.
   To make them compile and fail for the real reason, add the inert `closing` parameter first (`whileClosable` runs its
   step and sets nothing). Run: C23 and L5 fail with the real symptom (*the waiter was refused `orphaned`*); C24/C26 and
   L5b are green already (they pin what stays). Record both.
2. The flag, the `end()` branch, the grace timer and `close()`; then the manager wiring. Re-run the two files, then
   `npm test` (lowered priority), `npm run typecheck`, `npm run lint`, `npm run ratchet`.
3. Docs; `plan-lifecycle`; the coai code gate; a pull request, merged after green checks.

## Tests

`consentTurns.test.ts` (mocked timers, `job()`/`setup()` as C7):

- **C23 a waiter behind a closable step at the bound is served next:** work opens a step with `whileClosable`; the
  bound runs out; the first is `timed-out`, its signal is aborted; the waiter is still pending (not `orphaned`), a new
  request is pending too, `turns.pending()` is 1; the step settles → the work settles → the waiter's work starts with
  its own signal, not aborted. Red first: the waiter is `orphaned`.
- **C24 a turn is not closable outside the step:** the same work, but the bound runs out (a) during the phase BEFORE
  `whileClosable` (the modal), (b) after the step settled, while the work goes on (the list answered): both orphan the
  waiter, as C7; and a step that rejects clears the flag (end after it orphans).
- **C25 a closable step that ignores the abort is orphaned at the grace:** the bound runs out; at `closeGraceMs - 1`
  the waiter is pending; at `closeGraceMs` it is refused `orphaned` and a new request too; the work settling later frees
  the slot. And: the work settling INSIDE the grace leaves no orphan and no timer (`process.getActiveResourcesInfo()`
  as C13).
- **C26 `clear()` and a gone request with a closable step open** resolve everything `gone`, orphan nothing, and leave no
  timer; `whileClosable` on a turn that already ended does not set the flag.

`sshAgentManagerLongerTurns.test.ts` (the rig; real timers, `consentTimeoutMs: 200`):

- **L5 (rewritten) a waiter behind the list at the bound is served next, with no orphan notice:** *Allow longer…*,
  the list open, a second login queued at once (as built: the manager's monotonic clock is frozen, so the waiter keeps
  its whole bound and no real-time wait can make the test flaky); the bound's real timer ends the first (`false`, *no
  answer in … — refused*); the abort cancels the list's token and the stub list ends (`sources[0].disposed`); the waiter's modal is shown (the
  second dialog), answered *Allow once* → `true`; `infos` holds no orphan text; presence 1 (the waiter's own click), the
  first request counted nobody.
- **L5b a waiter behind a MODAL at the bound is refused `orphaned` with the notice, once** — the contrast beside L5, in
  the same file, so the two behaviours sit on one screen (`sshAgentManagerTurns.test.ts` T11 stays as it is).
- **L5c the client going away while the list is up:** `signal` aborted → the waiter is served, no notice.
- The existing T-tests and L20/L20c (stale pick after the abort) pass unchanged: they are the proof that nothing signs.

## Documentation

- `research/module_extension.md`: the *One prompt per key* row (the paragraph that says "orphans the slot exactly as for
  a modal … a closable turn is a recorded follow-up", and the sequence diagram line "the slot is orphaned BEFORE the
  abort, the modal stays, the list closes through its token") and the *Allow longer…* row's sentence on the bound and the
  list: replace with the closable flag, the grace and the two tests.
- `CHANGELOG.md` `[Unreleased]` → *Fixed*: **A request waiting behind the *Allow longer…* list is no longer refused when
  the list times out.** … no orphan notice; a prompt still open (modal) behaves as before (#280).
- `research/PLAN_ssh_allow_longer_windows_E3.md` is history and stays; its §9 follow-up line is answered by this plan's
  promotion.

## Delivery

After the merge, the fix ships in the next extension release, cut by release-please on `main` (`extension-v*`), with
the other fixes of the same night (owner's word, 2026-12-05: merge and release when everything is green). The release
is checked as the task-lifecycle rule says: a NEW `release.yml` run, event `push`, for `refs/tags/extension-v<x>`,
whose head is the tag's commit, then the Marketplace version. The plan was promoted to `research/` with the code, at the coordinator's word.

A hand check on the installed version is recorded for the owner: open a login prompt, choose *Allow longer…*, let the
bound run out with the list open while a second request waits — the list closes, the second request is asked next,
and no "still open" notice appears. node:test has no VS Code, so the real QuickPick's close is not proven by a test.

## Out of scope

- Making the *modal* closable (VS Code cannot) or showing the person a different notice for it.
- Any change to what a list answer means, the offer rules, windows or the bound itself (`CONSENT_TIMEOUT_MS`).
- The broker's own modal (`agentConsent.ts` consumers other than the SSH agent): it does not use `ConsentTurns`.
- Other closable dialogs: none exist today; the flag is the seam for them.

## Definition of Done

- [x] C23-C26, L5, L5b, L5c written first; C23 and L5 watched RED with the real symptom, then green; whole `npm test`,
      typecheck, lint, `npm run ratchet` green; the manager stays under 800 lines.
- [x] Nothing signs on the new path (L20 family unchanged and green); a modal still orphans (T11, C7, L5b).
- [x] `research/module_extension.md` and `CHANGELOG.md` updated; this plan promoted (`IMPLEMENTED`, deviations,
      `todo/README.md`, `research/README.md`) and `node .agents/conventions/tools/plan-lifecycle.mjs` clean.
- [ ] The coai plan gate and code gate ran; every finding resolved; the summary says how many reviewers answered.

END OF PLAN
