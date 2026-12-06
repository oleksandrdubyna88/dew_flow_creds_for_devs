# PLAN E1 — the lock signal, end to end: the stories of #270 and what each proved

> Status: **IMPLEMENTED, 2026-12-06.** On `feat/lock-ends-every-window`: not merged, not released. Written after the build, as its record (the parent's Changes 1).
> Scope: the one epic of [PLAN_lock_ends_every_window.md](PLAN_lock_ends_every_window.md) — the design, the open questions and the Definition of Done are there.

Parent: [PLAN_lock_ends_every_window.md](PLAN_lock_ends_every_window.md), `## Epics`, E1. Changes to these stories are
lines of the parent's `## Changes`. Section and test numbers (§4.3, K5, X17) are the parent's.

**How to read "red".** Each story's tests were written first and watched failing, with the message quoted. Where the
first run after the code was green at once, the code was then broken on purpose and the tests watched again — a test
that never failed proves nothing. Every run was under a 4 GB memory cap.

## S1 — the signal (cornerstone)

- **Built.** `lockSignal.ts` (no `vscode`): one stamp file, `<storage>/lock-signal/stamp`; `publish()`, `look()`, the
  node adapter with a bounded read, the sweep of old drafts; `replaceFile.ts`, the draft-and-rename write shared with
  `bridgeOptIns.ts`.
- **Tests.** `lockSignal.test.ts` G1–G13, G7b, G7c, G12b–e; `replaceFile.test.ts` R1–R4.
- **Red.** `TS2307 Cannot find module '../lockSignal'`. For the code gate's finding (a draft that cannot be removed was
  dropped silently): R4 `[]` where one problem was expected, G12e, the `bridgeOptIns` test (one warning, not two) and
  X11b; with `ENOENT` reported too, R3 and the older *a write that fails is told* test are red.
- **Proved.** What is a signal and what is not (C5): the stamp found at start, a window's own lock, the same bytes
  written again and a draft are none; another window's lock is one, once. On real files a lock published by one signal
  is seen by the other's very next look, with no timer. A read that fails is `unreadable`, never "no lock". A write
  that fails throws its own error, and a draft it could not take away is said beside it.

## S2 — the holder of the book is the reader (cornerstone)

- **Built.** `SigningWindows` (`sshAgentWindows.ts`): every read of the book goes through `looked()`; the look timer
  (`LOCK_LOOK_MS`); `covering` and `uncrossed`, the last check; `SshAgentServer.stillAllowed` and `signUnlessLocked`.
- **Tests.** `sshAgentWindows.test.ts` K1–K7, K3b, K4b, K4c, K7b, K5 and K5b (the scan); `sshAgentServer.test.ts` V1, V1b.
- **Red.** Compile errors first (no `LOCK_LOOK_MS`, no fourth constructor argument, no `covering`, no `uncrossed`); K1–K7
  then passed at their first run, so: `live()` reading `this.book` → K2, K5, K6 red; `uncrossed` answering true → K7,
  X17, X18 red. V1 `14 !== 5` (a signature where a FAILURE was expected), V1b `0 !== 1`.
- **Proved.** A lock made elsewhere does to the book what a lock here does (C2): no window, the epoch moved once, also
  with nothing open. No member of the holder reads the book for a decision without the look (K5). A request that has
  not passed the last check when the lock is published is refused; one a person answered keeps its one signature.
  A signal that cannot be read ends what is open and, with nothing open, replaces nothing (C6).

## S3 — the wiring and two windows

- **Built.** `connectAgentToLock` ends this window's windows, then publishes, and warns when it cannot (C4);
  `connectAgentToOtherWindows` gives the holder its port; the voice's log line and notice; `vaultLockRig.ts`.
- **Tests.** `sshAgentLockElsewhere.test.ts` X1–X18, X3b, X10b, X11b — two module graphs over one real folder.
- **Red.** X1 *B signed without asking after the vault was locked in A*; X2–X5, X9, X11, X12, X14a, X14b, X17. After
  the code, with the port's assignment deleted 12 tests are red (X1–X5, X9, X12, X14a/b, X17); with `publish()` removed
  13 (the same without X12, plus X8 and X11). X6, X7, X8, X10 and X13 were green before the code, as the parent's §6.3 says.
- **Proved.** C1 through the real manager and the real `VaultKeys`: every road to a lock in A ends B's windows; a prompt
  open across the lock signs once and opens no window; a request that waited behind a prompt is asked; the grant racing
  the lock, in both orders, never leaves a window that is used. No false fence (X6–X8). A closed B and an unwritable
  or unreadable stamp behave as the parent's §4.6 says.

## S4 — the texts

- **Built.** `sshAgentTexts.ts` (`LOCK_REACH`, the notices and warnings), the prompt and the list of lengths, the three
  help articles in five languages, `package.json`, the README.
- **Tests.** `sshAgentWords.test.ts` R-c and M; `sshAgentHelp.test.ts` H3, H3b; `sshAgentTexts.test.ts` T-l, T-n;
  L18 in `sshAgentManager.test.ts`.
- **Red.** Twelve tests on the old sentences (H3, H3b, L18, T-l, T-n, R-c, M, the modal and the list texts).
- **Proved.** Every user-facing sentence that says a lock ends the windows names the profile-wide reach, in five
  languages; R-c's patterns reject each of the nine old sentences. No text promises a time.

## S5 — two real processes, and the documents

- **Built.** `ssh-agent-itest.cjs` section 12 (`itestLockElsewhere.cjs`, `itestLockChild.cjs`); `research/`; the CHANGELOG.
- **Red.** The section was written after the code, so its red is a break on purpose: with `uncrossed` answering true,
  *the covered request is REFUSED — the real client fails — exit 0*, and two more checks fail.
- **Proved.** With a real socket and a real `ssh-keygen -Y sign`: a lock in another PROCESS ends this one's window; a
  prompt open across a lock signs once; a covered request is refused when the other process's lock completes before
  its last check.
- **Not proved.** Two real extension hosts of one VS Code profile (the owner's hand check, the parent's §6.5), and
  anything on Windows: every run was on WSL2 Ubuntu, without `sshd`.
