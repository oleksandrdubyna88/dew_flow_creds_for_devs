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
  with nothing open. No member of the holder reads the book for a decision without the look (K5). A covered request
  whose last check sees the lock is refused (when a check sees it: S9); one a person answered keeps its one signature.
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
- **Tests.** `sshAgentWords.test.ts` R-c with its two companions (*R-c reads something*, *R-c's patterns see every
  old sentence*) and M; `sshAgentHelp.test.ts` H3, H3b; `sshAgentTexts.test.ts` T-l, T-n; L18 in
  `sshAgentManager.test.ts`.
- **Red.** Twelve tests on the old sentences (H3, H3b, L18, T-l, T-n, R-c, M, the modal and the list texts).
- **Proved.** Every ENGLISH user-facing sentence that says a lock ends the windows names the profile-wide reach
  (R-c, whose patterns reject each of the nine old sentences). In each of the five languages each of the three help
  articles holds a sentence that names the lock and the profile together (H3, H3c — sentence by sentence since S9).
  No text promises a time.
- **Not proved.** That a translation holds no OTHER sentence saying "this window only": the four translations are
  not scanned sentence by sentence.

## S5 — two real processes, and the documents

- **Built.** `ssh-agent-itest.cjs` section 13 — 12 until the merge of S7 — (`itestLockElsewhere.cjs`, `itestLockChild.cjs`); `research/`; the CHANGELOG.
- **Red.** The section was written after the code, so its red is a break on purpose: with `uncrossed` answering true,
  *the covered request is REFUSED — the real client fails — exit 0*, and two more checks fail.
- **Proved.** With a real socket and a real `ssh-keygen -Y sign`: a lock in another PROCESS ends this one's window; a
  prompt open across a lock signs once; a covered request is refused when the other process's lock completed after
  the cover and before its last check began (the race is placed there, right after `covering` answered).
- **Not proved.** Two real extension hosts of one VS Code profile (the owner's hand check, the parent's §6.5), and
  anything on Windows: every run was on WSL2 Ubuntu, without `sshd`.

## S6 — the security review's findings (the parent's Changes 12 and 13)

No High. Two Medium and four Low, all accepted and built; what stays open is the parent's §2 (1) and §4.9.

- **Built, Medium 1 — a publish that fails must not fail open.** `LockSignal.publish` tries, in order, until one works:
  a new stamp by draft and rename; the same once more; the stamp written over in place (`overwrite`); the stamp removed
  (`remove`). What is left is read back and remembered as seen. A lock told by a later step is one line in the agent
  log. Only when every step fails does `connectAgentToLock` speak: an ERROR message (`othersNotToldError`) that the
  other windows may still sign, and what to do — lock the vault in each, or close them.
- **Built, Medium 2 — a lock cannot be hidden by putting bytes back.** On POSIX the stamp's mark is its inode, its
  change time (in nanoseconds) and its bytes, read through one descriptor (`fstat`). A stamp that was seen and is gone
  is a lock; while it stays gone every look is `unreadable` (said once, with the way out: the next lock in any window
  writes a stamp) — never "no lock", so a lock made and removed between two looks is not missed.
- **Built, Low.** (3) The stamp is opened `O_NOFOLLOW | O_NONBLOCK` and must be a regular file: a link or a FIFO is
  `unreadable`, and cannot hang the extension host. (4) The draft is made with `wx`, a name with 64 random bits, `0600`;
  a file already there under that name is neither written nor removed. (5) The gate's yes is an `Approval` object made
  when the request arrives (`SigningWindows.arriving`); the server hands that object back at the last check, and the
  holder refuses anything it did not make — the request's buffer no longer stands for the request. A gate that answers
  anything but an object is refused by the server. (6) Tests, below.
- **Tests.** `lockSignal.test.ts` G6b, G9, G14, G14b, G15, G16, G16b, G12e, G12f (two processes), G17, G17b, G18, G19,
  G20; `replaceFile.test.ts` R4–R6; `sshAgentLockElsewhere.test.ts` X11, X11b, X11c, X11d, X19;
  `sshAgentWindows.test.ts` K5, K5b, K7c; `sshAgentServer.test.ts` V1, V1c, V2; `sshAgentLastCheck.test.ts` S1–S4;
  the itest's part 4 (a second window B: a key's prompts are counted per manager, #260).
- **Red, watched before the code.** G6b *nothing there twice read as "no lock was made"* (`'no' !== 'unreadable'`);
  G17 *the lock was hidden by writing the old bytes back*; G17b (the same file moved back); G19 `'no' !== 'unreadable'`;
  G20 `spawnSync … ETIMEDOUT` — the look hung on the FIFO for the whole 10 s; R5 (the draft's name had no random part);
  X11b and X11c `0 !== 1` (no error message). The approval's tests did not compile (`arriving` did not exist).
- **Red, by a break on purpose** (written with or after the code). The in-place step removed → G9, G12e, G15, G16, X11;
  `uncrossed` allowing what it did not make → K7c, X19; the server approving any truthy answer → V1c; an `await`
  between the last check and the signature → V2, S1, S4. X11 and X11d were green at their first run, on the signal
  already built.
- **Proved.** With the stamp's folder taking no change, A still tells B (X11; with two real processes, the itest's part
  4). A reader spinning while another process publishes 2000 locks never reads a partial stamp or none, and every look
  follows what it read (G12f). Two requests in ONE buffer do not share a fate (X19). No promise job and no tick runs
  between the last check and `key.sign` (V2), and nothing on the road from there to `crypto.sign` can defer (S1–S4).
- **What the parent's §6 rows say now.** G5: the same mark read again is no signal (on real files a touch IS one). G6:
  gone is *locked* once, then *unreadable* (G6b). G9: a publish of which every step fails throws with every reason.
  X11: A cannot replace the stamp, writes over it in place, and B's window ends; X11c is the error when no step works.
  K5: the book is touched directly only at nine listed SITES, statement by statement — a second read in a listed
  member, `this['book']` and an alias of `this` are each reported. V1: the last check is asked about the approval.
- **The cost, accepted by the review's choice.** On POSIX a touch or a restore of the stamp ends the windows as a lock
  would, and the notice then names a lock nobody made. After a publish by removal no window keeps a signing window
  until the next lock.
- **Not proved.** Windows: only bytes are compared there, the open flags do not exist, and whether a rename over a
  stamp another process is reading fails was not measured — G12f, G17–G20 and X11/X11c are skipped on Windows. A
  network or synced storage folder. The step by removal with real files (it is shown over the fake port, G16, and by
  removing the stamp by hand, X11d, G18).

## S7 — the merge of main: certificate logins (#279) and OpenSSH-format keys (#440)

- **What main brought.** A login with an OpenSSH user certificate of the signing key is classified as that key's login
  (`sshAgentProtocol.ts`), so a login window covers it. A key in the OpenSSH format is read by `sshKeyOpenSsh.ts`, which
  signs one constant of its own when the key is read. The itest got a section 12 of its own, so #270's became 13.
- **Read, not assumed.** A certificate login changes only what the request is CALLED: the purpose carries
  `certificate: true`. The client still asks for a signature of the plain key, and the server takes it down the one
  road — `confirm`, the approval, `signUnlessLocked`, `stillAllowed`, `crypto.sign`. No code of #279 signs.
- **Built.** `sshAgentLockElsewhereWire.test.ts` (its name since S8) X20, through the real server and the real classifier on a real
  socket, two windows over one folder. S3 of `sshAgentLastCheck.test.ts` now reads every SSH source (`ssh*.ts`) and
  what each `crypto.sign` signs: the one site off the road is the reader's self-test, which signs its own constant.
- **Red, by a break on purpose.** With the server's last check taken out, X20 fails: *a covered certificate login was
  signed after the vault was locked in A* (`true !== false`).
- **Proved.** In window B a certificate login opens a login window, the next is covered, the one whose signature comes
  after A's lock is answered with a failure and no dialog, and the one after that asks again and signs.
- **Not proved.** A real `ssh` with a real certificate across a lock in another window: the certificate leg of the
  itest's section 7 has one window, and needs `sshd`, which this machine does not have.

## S8 — the merge of main: a long window never covers a request marked as forwarded (#271)

- **What main brought.** The server reads OpenSSH's `session-bind` and hands every request's ORIGIN to the gate
  (`confirm(…, origin)`, required); a login whose origin is `forwarded` or `unreadable` is never covered by a login
  window. The itest got a section 13 of its own, so #270's became 14, and its login-window world moved to
  `itestLoginWorld.cjs`.
- **How the two compose, read in the code.** Both changed `confirm`: it now takes the origin (#271) and answers an
  approval (#270). The origin decides only the CLAIM (`longWindowClaim`), so which window may cover a request; the
  approval and the last check are the same for every origin, on the one road. A forwarded request a 10-minute window
  covered is therefore refused like any other when its last check sees the lock.
- **Built.** The merged `confirm` in the server, the manager and the two test rigs (`sshAgentServerRig.ts`, which both
  branches had made, and the stub server of `sshAgentWorld.ts`); the lock link of `itestLoginWorld.cjs` is given the
  signal it publishes to; `sshAgentLockElsewhereWire.test.ts` X21 beside X20; R-c of `sshAgentWords.test.ts` reads the
  prompt of every origin.
- **Red, by a break on purpose.** With the server's last check taken out, X21 fails: *a covered forwarded login was
  signed after the vault was locked in A* (`true !== false`), and X20 as in S7.
- **Proved.** Through the real server, with the frame a real `ssh -A` sent: inside a login window a forwarded login
  and one behind an unreadable mark each ask; the 10-minute window that then covers a forwarded login ends at a lock
  in the other window — the covered one is answered with a failure and no dialog, the next ones ask.
- **Not proved.** A real `ssh -A` across a lock in another window: the itest's section 13 has one window and needs
  `sshd`. Whether a forwarded request should ride even the 10-minute window is #271's question, not this plan's.

## S9 — the review of the pull request (CodeRabbit, eight threads; the parent's Change 14)

Each thread was read against the code first. All eight were real; one is fixed in code, one in what the documents
promise, and the rest in tests and texts.

- **1, a lock that left nothing behind.** B starts where no lock was ever made. A's first lock makes the stamp; a
  later lock of A can only REMOVE it; B looks after both, reads nothing where it had read nothing, and answers *no*.
  S6 had written this down as accepted ("a window that never saw a stamp cannot tell none yet from removed") — true
  of a process that deletes the stamp, but here the product's own last step hid a lock. **Built:** the step no longer
  unlinks the stamp, it renames it to `stamp.gone` beside it (`goneStampFile`; one rename, which replaces an older
  one). A window that never knew of a stamp and finds no stamp reads that place: a removed stamp there is the lock
  it missed — *locked* once, then *unreadable* until a lock writes a stamp again, as for a stamp once seen — and a
  window that STARTS there knows a stamp was made. A read of that place that fails is *unreadable*, never *no*.
  **Red:** G21 *nothing where nothing was read as "no lock was made": b keeps a window across two locks*
  (`'no' !== 'locked'`), G21b, G21c (`'no' !== 'unreadable'`), G22 on real files (`[] !== ['stamp.gone']`), X11e *B
  read nothing where it had read nothing, and signed without asking after two locks in A* (`1 !== 2`). **Fixtures that
  moved with it:** a folder in the stamp's place is now moved aside by the last step, so G12e and X11b plant one in
  both places; G8 counts the second read at start; G12f records the reads of the stamp only.
- **2, a lock published while the last check reads.** B opens the stamp, A replaces it, B reads the file it opened
  and signs. Not closed in code: a second look at the path after the read would move that instant, not remove it —
  A can publish after the second look as well — and no cross-process lock is built (the code gate). **Changed:** what
  is promised. A request is refused when its last check SEES the lock, and a check sees every lock published before
  its read began; a check already begun, and a request past it, may still complete. The parent's C1, §4.3, §4.5 and
  §4.9, the module document, `research/README.md`, the CHANGELOG and the holder's comment say that.
- **3.** `module_tests.md`: the itest row and the rows of K7, X17, X20, X21 and the race say where the lock is placed —
  after the cover, before the last check begins.
- **4.** H3 only showed that the word *profile* stands somewhere in each article. It now needs ONE sentence that
  names the lock and the profile, per article and language (H3c: two sentences are not that claim). R-c stays
  English-only, and S4 and the module documents say exactly that.
- **5.** The parent's §4.9 said the 2 s timer narrows a late rename on network storage to 2 s. It does not: every look
  reads the same late folder. Said there, in the module document and in the CHANGELOG.
- **6.** The README and the CHANGELOG say that the idle time is counted per window: an idle window's auto-lock ends the
  signing windows of a window in use (the parent's Q1, at its default).
- **7.** G17b waits out the file system's tick before the link as well as after it.
- **8.** X20, X21 and X17 placed the lock at "B's next look", and the 2 s look timer looks too. **Red:** with that
  tick made by the test between the hook and the request, X20 and X21 fail (`true !== false`: the request was asked,
  not covered). **Built:** `afterTheCover` of `vaultLockRig.ts` hooks the holder's `covering`, as the itest does;
  the three tests keep the tick. X14a and X14b keep the hook of the look: no window is open there, so no timer runs.
- **Not proved.** A publish that falls to the removal by itself on real files (the fake port shows it, G16 and G21;
  on real files the port's removal is called directly, G18, G22, X11e). Windows, as in S6: whether `rename` onto an
  existing `stamp.gone` that another process has open fails there was not measured — it would be one more failed
  step, said as the error of C4. A process that deletes both the stamp and `stamp.gone`.

## The two re-reviews of the parent plan (its `- re-reviewed` lines)

Before approval, the coai plan gate (codex only) added the second look of §4.3 and the release box of §10. The first
re-review (Changes 1–11) read every section against the code and fixed: §2 named the auto-lock default as 60 (it is
720, `autoLockSetting.ts`); §4.4 named the manager's `endAllWindows` where the holder applies the book's rule itself.
Smaller? In one place: C1's promise (Change 11); nothing of §3–§7 was cut. The second (Changes 12–13) fixed: C5 and
§4.8 still promised that a touched stamp is no signal. Smaller? No; C5 lost that one promise.
