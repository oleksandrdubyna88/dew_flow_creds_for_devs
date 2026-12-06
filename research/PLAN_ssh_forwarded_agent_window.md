# PLAN — a long SSH login window never covers a request that came through a forwarded agent

> Status: **IMPLEMENTED, 2026-12-06** (commit e54a7585; not released, not pushed; deviations and what is still open at
> the end, *As built, and deviations*). Scope: the extension's SSH agent (`src_vs_code/src/sshAgentProtocol.ts`,
> `sshAgentServer.ts`, `agentConsent.ts`, `sshAgentManager.ts`, the prompt and hint texts), their tests, one live section of the SSH agent itest, the help in five languages, the README, the CHANGELOG and `research/`. Extension only; no server, format or contract change.
>
> Issue: [#271](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/271). The open tail of
> [PLAN_ssh_allow_longer_windows.md](PLAN_ssh_allow_longer_windows.md) §18 (#197), next to #259. The coai plan
> round passed on f34a4f1f (one reviewer, codex); its two findings are accepted and written into §6 and §7.
>
> Sections 1 to 12 below are the plan as it was approved: "today" in them is the code before e54a7585. What the code
> does now is in `research/module_extension.md` (the SSH agent's table, row *A long login window never covers a request
> marked as forwarded*) and `research/module_tests.md` (the section of the same name).

## 1. What the issue asks, and what was decided before

**The title is the requirement, not today's behaviour.** Today a long login window DOES cover a forwarded request: the
agent cannot tell one from a local request (§2). The issue asks to end that.

- **Who decided, and when.** The owner, 2026-10-21, question Q-C of E3 of #197: *"E3 does nothing about OpenSSH's
  `session-bind` `is_forwarding`; a long window that never covers a forwarded request is a follow-up GitHub issue next
  to #259. `longWindowClaim` stays the one place such an input would join."*
  (`research/PLAN_ssh_allow_longer_windows_E3.md:133-135`, table row `:746`; the open tail,
  `research/PLAN_ssh_allow_longer_windows.md:719`.)
- **Why.** E3 added windows of 1, 4, 8 and 12 hours for SSH logins. #259 had already said that with a window open
  every process on a host the agent is forwarded to signs silently (`research/PLAN_ssh_allow_longer_windows.md:82-84`).
  The issue: *"A request from a remote host the user forwarded the agent to should not ride such a window silently."*
- **So this is neither a defect report about "never covers" nor an existing safety rule to relax.** It is a safety rule
  that was decided and not built. The work is to build the exclusion.
- **What stays, by the issue's own words:** a forwarded request still gets the per-use prompt and the 10-minute window,
  as today.

A window that DOES cover forwarded logins for one approved destination host is not what the issue asks. It is open
question Q4 (§9), with the default "not in this plan".

## 2. What the code does today (read on `origin/main` 7dc70f04, 2026-12-06)

| Fact | Where |
|---|---|
| The agent answers two messages, identities (11) and sign (13). Every other frame, the extension message (27) included, gets FAILURE and changes nothing | `src_vs_code/src/sshAgentServer.ts:206-216` (`handle`; the comment at `:211-213`); message numbers `sshAgentProtocol.ts:24-30` (no extension number) |
| A connection keeps only an abort signal and its reply chain. Nothing about where its requests come from | `sshAgentServer.ts:97-132` (`Connection`) |
| Frames are dispatched in arrival order, each synchronously up to its first `await`; an oversize frame closes the connection | `sshAgentServer.ts:177-203` (`received`, `hangUp`, `dispatch`); `MAX_FRAME_BYTES` `sshAgentProtocol.ts:43` |
| The gate is called with the key, the purpose, the data, the abort signal and the flags. No origin | `sshAgentServer.ts:67` (`confirm`), `:235-236`; wired at `sshAgentManager.ts:423` |
| The claim that decides a long window is made once, at arrival, from the purpose and the SHA-1 answer | `agentConsent.ts:195-203` (`longWindowClaim`); `sshAgentManager.ts:493-500` (`arrivalOf`) |
| A login window is asked only for the claim `login`; the offer of *Allow longer…* reads the same claim | `sshAgentManager.ts:506-509` (`coveringAt`), `:583-585` (`offerFor`); `agentConsent.ts:220` (`LOGIN_CLAIMS`), `:237-253` (`NO_OFFER`), `:259-262` |
| The offer is asked three times (button, before the list, at the pick); a waiting request is checked again | `sshAgentManager.ts:562-625`, `:641-663` |
| The prompt warns in general words: *"a host you forwarded the agent to — uses this key without asking"* | `sshAgentTexts.ts:188-191` (`WINDOW_RISK`); the modal `:172-181`; the reason slot `:196-200` |
| The *Forward the SSH agent (-A)* hint says a forwarded request rides the same windows, long ones included | `entityFormPage.ts:136-140`, `:356`; pinned by `test/entityFormPage.test.ts:741` |
| The module document says the same, and names this issue | `research/module_extension.md:5783-5788`, `:6399` |
| The help says a long window lets *every SSH login with that key* through | `helpEn.ts:188-189` (`ssh-agent`), `:212` (`wsl-relay`); the same article ids at `:183` and `:207` of `helpDe.ts`, `helpEs.ts`, `helpRu.ts`, `helpUk.ts` |
| The live rig: real `ssh` logins against real `sshd -d` through the real manager, with a login window (section 7); a real forwarded agent, but the system's `ssh-agent`, not ours (section 8) | `scripts/ssh-agent-itest.cjs:634-647`, `:739-759` (792 lines of the 800 limit); `scripts/itestSshd.cjs:102`, `:177`; `scripts/itestForwardAgent.cjs:69` |

**Result:** with a 12-hour login window open, any process on a host reached with `ssh -A` gets a login signature for
any server that trusts the key, with no prompt, until the window ends.

## 3. OpenSSH facts

**Verified by reading the OpenSSH portable sources, tag `V_9_9_P2`, 2026-12-06** (the extension's full name is
`session-bind` plus OpenSSH's vendor suffix; it is not written whole here because the public-hygiene check reads
`name@domain` as an e-mail address):

| Fact | Where |
|---|---|
| The message: byte 27, the extension name, `string hostkey`, `string session identifier`, `string signature`, `bool is_forwarding` | `PROTOCOL.agent` §1; built by `ssh_agent_bind_hostkey`, `authfd.c:753-779` |
| **Forwarding:** when the server opens an agent channel, the client opens a NEW connection to the local agent, sends the bind with `is_forwarding = 1` and waits for the reply, and only then joins the channel to that connection. So the client's mark is the first frame of every forwarded connection, before any byte from the remote host | `clientloop.c` `client_request_agent`, `:1828-1832`, then `channel_new` |
| **A login of its own:** before it asks for identities, the client sends the bind with `is_forwarding = 0` | `sshconnect2.c:1642-1646` |
| A refused bind is a `debug2` line in both places; the client goes on. Neither call has a condition or an option that turns it off | the same lines |
| OpenSSH's own agent reads the flag as "not zero", allows 16 bindings per connection, refuses a new one after a binding made for authentication, and remembers that a bind was attempted even when it failed | `ssh-agent.c:1692-1772` (`:1702`, `:1757`), `:103`, `:485-488` |
| First release with the bind: 8.9. `ssh_agent_bind_hostkey` does not occur in `authfd.c` or `clientloop.c` of `V_8_8_P1` and does in `V_8_9_P1` | counted in both tags |
| The binding proves which server a key exchange was made with, not who made it: host key, session identifier and signature are all in the hands of the client of that exchange. OpenSSH says its own constraints hold only *"when it is forwarded by a cooperating ssh"* | `PROTOCOL.agent` §1; `ssh-add.1:206-215` |

**Measured on this machine, 2026-12-06:** the WSL `ssh` is OpenSSH 10.2p1 and the Windows built-in `ssh.exe` is 9.5p2.
Both are newer than 8.9.

**Read in this repository, not run:** the WSL relay copies bytes, one Windows child per accepted connection
(`src_cli/src/RelayPipe.cs:159-160`, `src_cli/src/AgentRelay.cs:347`), so a bind sent by `ssh` in WSL should arrive
unchanged and on its own connection.

**Assumed, not verified:**

- The Windows `ssh.exe` sends the bind over the named pipe (it should: the same `authfd.c`). Step 0 measures it.
- Older Windows builds ship an `ssh.exe` older than 8.9 (from memory).
- Other clients (PuTTY family, Paramiko, Go libraries) send no bind (from memory).
- `ProxyJump` makes a local connection per hop and forwards no agent (known behaviour; not read in the source today).
  The itest pins it.
- No request was sent through a live forwarded agent in this task. Step 0 and the itest do that.

## 4. Threat model

**What is protected:** a login signature with a key the agent serves, while a long login window (up to 12 hours,
`allowWindows.ts:77-80`) is open for that key.

| # | Who | What they can do | Today | After this plan |
|---|---|---|---|---|
| T1 | Root, or any process of the login user, on a host the person reached with agent forwarding (`-A`, `ForwardAgent`) from OpenSSH 8.9 or newer | Send any agent frames over the forwarded channel, any number, for as long as the connection lives. They cannot send a byte before the local client's mark and cannot change it | A login signature with no prompt, for the life of the window | Every such request asks, or rides only a 10-minute window |
| T2 | The same host, when the local `ssh` is older than 8.9, is not OpenSSH, or the socket travels another way (a remote stream forward of the socket, `socat`, a socket mounted into a container) | The same. No mark arrives | As T1 | **Unchanged: the agent cannot see it.** The help and the hint say so. Q1 |
| T3 | A local process of the person | Reaches the socket directly | Rides the window, by #197's design (`WINDOW_RISK`) | Unchanged. It can also fake the mark; that only takes its own requests out of the long window |
| T4 | A hostile server the person logs in to | Chooses its host key, the key-exchange signature and the session identifier that the client copies into the bind | — | No gain: each is a length-prefixed string the local client writes; the flag is the client's. A bind larger than the frame limit closes the connection (the existing rule, `sshAgentServer.ts:179-182`) |
| T5 | T1, asking again and again | Prompt after prompt | #260's budget: 6 prompts per key in 10 minutes | Unchanged; forwarded prompts count in the same budget |

**Why the rule is "marked as forwarded" and not "proven local".** A rule that needed a bind with the flag 0 would not
stop T2: a process that reaches an unmarked connection can open a key exchange of its own with the server it wants and
send a bind that is valid in every field (§3, last row). It would only take every long window away from older clients.
The mark is trustworthy for one reason: on a forwarded connection the person's own `ssh` writes it first.

**Not goals:** the 10-minute window (Q2); hiding the key list from a forwarded connection; verifying a binding's
signature; OpenSSH destination constraints; a window per destination host (Q4).

## 5. Design, on one road

```mermaid
sequenceDiagram
    participant R as process on the remote host
    participant S as ssh on this computer, 8.9 or newer
    participant A as CredsForDevs agent
    S->>A: connection 1 - bind with flag 0, identities, sign the login to the host
    Note over A: connection 1 is not marked, a login window may cover it
    R->>S: opens the forwarded agent channel
    S->>A: connection 2 - bind with flag 1, the first frame, written by ssh
    Note over A: connection 2 is marked forwarded for its whole life
    R->>A: connection 2 - sign request, relayed by ssh
    Note over A: the claim is forwarded-login, no long window, no Allow longer
```

1. **Read the mark (pure).** `sshAgentProtocol.ts` gets the extension message number and one function that reads a
   frame as one of: not a bind, a bind for authentication, a bind for forwarding, a malformed bind. "Forwarding" is any
   flag byte that is not zero, as OpenSSH reads it. "Malformed" is a frame of type 27 whose name cannot be read, or whose
   name is the bind's and whose rest is not exactly three strings and one byte with nothing after it. The name is built
   with the existing `OPENSSH` constant (`sshAgentProtocol.ts:235`), so no hygiene exemption is needed. No signature is
   verified and no key is parsed: nothing is GRANTED on a bind, so nothing needs proof.
2. **Keep the mark (per connection).** `Connection` gets one flag, off at the start. It turns on for a forwarding bind
   and for a malformed one (fail closed) and never turns off. It is set in `dispatch`, synchronously, before the frame
   is handled, so the next frame of the same chunk already sees it. One log line when it turns on.
3. **The reply does not change.** A bind is still answered FAILURE: the agent does not verify the binding, so it does
   not say it recorded one, and OpenSSH treats the refusal as a debug line (§3). The agent stays read-only.
4. **Hand the origin to the gate.** The sign path reads the flag when the request arrives and passes a REQUIRED origin
   (`forwarded` or `unmarked`) to `confirm`. Required, so the compiler finds every caller and none can default to
   "local". `unmarked` is the honest name: the agent knows a mark, not a place.
5. **The claim, in the one place it is made.** `longWindowClaim` takes the origin. A login with the origin `forwarded`
   is the new claim `forwarded-login`, whatever its digest. It joins `LOGIN_CLAIMS`, and `NO_OFFER` gets its reason
   after the "logins only" row. `coveringAt` already asks the login scope for the claim `login` only, and `offerFor`
   already reads the claim at all three checks, so the gate and the offer need no new rule. That is the road Q-C named.
6. **Decided once, at arrival,** like the generation and the SHA-1 answer. A later bind on the same connection changes
   later requests only. An attacker gains nothing from the order: the flag only turns on, and on a forwarded connection
   the client's mark is first.
7. **The 10-minute window is unchanged.** The `all` scope covers a forwarded request, and *Allow for 10 minutes* on a
   forwarded prompt opens that window, as the issue says.
8. **The prompt says it.** A forwarded request of any purpose gets a line of its own, written only by this build, in
   the place the server line has (`sshAgentTexts.ts:172-181`). The log lines of a forwarded request say so too.

**Size limits.** `sshAgentManager.ts` is at 794 of 800 lines: the change there is one field of `Arrival` and edited
lines, with no new method; the new words live in `sshAgentTexts.ts` (413) and `sshAgentVoice.ts` (79).

## 6. Texts, docs and help

Each sentence is pinned by a test that reads strings.

**No text promises more than the mark gives** (plan gate, finding 0). The exclusion applies to agent forwarding that a
cooperating OpenSSH client, 8.9 or newer, MARKED. Every text below that states the exclusion also names what carries no
mark, and says a long window still covers it: an older `ssh` or another client, and an agent socket passed on by other
means (`ssh -R` of the socket, a container mount, `socat`).

| Where | Change |
|---|---|
| Modal, forwarded request (`sshAgentTexts.ts`) | A line of its own: *"Forwarded request: the ssh on this computer marked it as passed on from a remote host (agent forwarding, -A)."* |
| Reason in place of *Allow longer…* (`agentConsent.ts` `NO_OFFER`) | *"Longer windows never cover a request that ssh marked as forwarded"* |
| Agent log (`sshAgentVoice.ts`) | One line when a connection is marked; the covered and asked lines of a forwarded request name it |
| The `-A` hint (`entityFormPage.ts:136-140`, `:356`) | Each request asks, except inside a 10-minute allow window. A longer login window does not cover a request that OpenSSH 8.9 or newer on this computer marked as forwarded; the exceptions, by name. Lengths still read from the constants |
| Help, **five languages** (`helpEn.ts` is the source; `helpDe.ts`, `helpEs.ts`, `helpRu.ts`, `helpUk.ts` follow; button names stay English) | `ssh-agent` → `usage`: after the SHA-1 sentence, a request marked as forwarded is never covered by a long window, its prompt says so, *Allow for 10 minutes* still covers it; the mark comes from OpenSSH 8.9 or newer on this computer, and the exceptions, by name. `ssh-agent` → `whatCanGoWrong`: the "any process that reaches the agent" sentence names the exclusion and its exceptions. `wsl-relay` → `usage`: "any SSH login with it" gets the same exclusion and limit |
| `src_vs_code/README.md:370-372` | The 10-minute paragraph and *A longer window, for SSH logins only* say the same, exceptions included |
| `src_vs_code/CHANGELOG.md`, `[Unreleased]` → *Changed* | A login marked as forwarded asks again inside a long window; what to do (answer it, or *Allow for 10 minutes*); the 8.9 limit and the exceptions |
| `research/module_extension.md` | `:5783-5788` and `:6399` stop saying the agent cannot tell; a row for the mark in the agent's table; the classifier contract names the new claim |
| `research/module_tests.md` | The new itest section and its flows; the RED record |

## 7. Build order

0. **Measure, before any code**, and record the result in this plan: the frames a real `ssh` sends on its own
   connection and on a forwarded one (a throwaway probe on the compiled `FrameReader`, against `sshd -d`); the Windows
   `ssh.exe` over the named pipe; `ssh` in WSL through the relay. One captured bind becomes the fixture the unit tests
   are checked against.
1. **Seam.** The required origin travels server → `confirm` → `arrivalOf` → `longWindowClaim`; the server always says
   `unmarked`. The parser's interface exists too, with a minimal stub that reads every frame as "not a bind", and the
   new claim and its texts exist as names (plan gate, finding 1). Behaviour unchanged, suite green, everything compiles.
2. **RED** on the seam: the tests of §8, each watched failing on its BEHAVIOUR with its real symptom, never on
   compilation.
3. The parser. 4. The connection's flag and the log line. 5. The claim and the offer reason. 6. The modal line, the log
   words and the hint.
7. **The live section** (§8), with its RED shown by reverting the line the behaviour depends on.
8. Help in five languages, README, CHANGELOG, `research/`.
9. Gates: Fable's security judgement on steps 3-5; coai `review_code`; the owner's hand checks.

## 8. Test plan (red first)

Names state the guarantee. Fixtures are built by one helper beside `test/sshUserauth.ts` and compared once with the
bind captured in step 0, so no test passes on a frame the parser quietly refuses.

**Parser (`sshAgentProtocol.test.ts`)**

- a bind with the flag 1 is a forwarding bind; with the flag 0 an authentication bind;
- any flag byte that is not zero (2, 255) is forwarding;
- a bind cut after the name, the host key, the session identifier or the signature, or with no flag, is malformed;
- bytes after the flag make it malformed;
- another extension name, the bind's name in another case or with one more byte, is not a bind;
- a frame of type 27 whose name cannot be read is malformed; frames 11 and 13 are not binds.

**Server (`sshAgentServer.test.ts`, a real socket)**

- a sign request after a forwarding bind reaches the gate as `forwarded` (RED on the seam: `unmarked`);
- with no bind, and after an authentication bind, it reaches the gate as `unmarked` (the positive pair);
- a forwarding bind followed by an authentication bind (the real two-hop chain) stays `forwarded`;
- a malformed bind marks the connection;
- the mark belongs to one connection: a second connection without a bind is `unmarked`, in both orders;
- a bind and a sign request in ONE chunk: the sign request is `forwarded`;
- a request whose prompt is open keeps the origin it arrived with when a bind comes later; the next request is `forwarded`;
- a bind is answered FAILURE and replies keep arrival order (bind, identities, sign);
- an oversize bind closes the connection and nothing is signed;
- the log names a marked connection once.

**Claim and offer (`agentConsent.test.ts`)**

- a forwarded login is `forwarded-login`, with a SHA-2 and with a SHA-1 signature; a forwarded Git signature is `not-login`;
- `forwarded-login` gets no offer, with the forwarded reason, before the lock and auto-lock reasons;
- every claim except `login` is refused an offer in the best case, iterated over the exported list of claims.

**Manager (new `sshAgentManagerForwarded.test.ts`, on `sshAgentLongerRig.ts`)**

- **a long login window does not cover a forwarded login** (RED on the seam: no dialog);
- with the same window, an unmarked login is covered (the positive pair);
- the forwarded prompt has three buttons and says why;
- a 10-minute window covers a forwarded login and a forwarded Git signature;
- *Allow for 10 minutes* on a forwarded prompt opens a 10-minute window and no login window;
- an *Allow longer…* answer that comes back although the button was not offered: allowed once, no list, no window, the notice says why;
- a forwarded login that waited behind another prompt is not covered by a login window opened meanwhile, and is covered by a 10-minute one;
- the log line of a covered or asked forwarded request names it.

**Texts**

- `sshAgentTexts.test.ts`: the forwarded line is in the modal of a forwarded request only, and a user name that holds the sentence cannot produce the line;
- `entityFormPage.test.ts:741`, rewritten: the hint says what §6 says;
- `sshAgentHelp.test.ts`: in each of the five languages the `ssh-agent` article names `ssh -A` and `8.9`, and each replaced sentence is absent from the file that held it.

**One road (a scan, with its companion):** `longWindowClaim` has exactly one production caller, and the scan finds it.

**Live, real forwarded agent — section 12 of the SSH agent itest**, in its own file `scripts/itestForwardedWindow.cjs`
(POSIX only; a missing `sshd` fails under `CI=true`; two `sshd -d` per leg, A and B, in the section's owned folder).
The two login helpers of section 7 move to `itestSshd.cjs` so both sections share them and the main script gets shorter.

1. Control: a local login to B with *Allow longer…* → 1 hour, then a second local login with no dialog.
2. **`ssh -A` to A, whose remote command is `ssh` to B.** The login to A raises no dialog. The login to B, asked from
   A through the forwarded socket, raises one, with no *Allow longer…* and with the forwarded reason. Answered *Allow for 10 minutes*, it logs in.
   RED today: *no dialog*.
3. The same again: no dialog, and the log names the 10-minute window, not the login window.
4. The rig's proof: the agent log holds the "marked as forwarded" line, so leg 2's request really came through the channel.
5. `ssh -J` through A to B with the login window open: no dialog for either hop (a jump is not a forward). If the
   rig's jump helper does not fit, the leg is recorded `not covered`, with the reason, in `research/module_tests.md`.

**By hand (Windows, the owner):** with a 1-hour login window open, `ssh -A` to a host from the built-in `ssh.exe`
and from WSL through the relay, then a login from that host: the prompt appears on Windows and names the forward.

## 9. Open questions, with defaults

| # | Question | Default |
|---|---|---|
| Q1 | A login with no mark at all (an `ssh` older than 8.9, another client, a raw socket forward): may a long window cover it? | **Yes, as today.** Requiring a mark of local origin stops nobody who can reach an unmarked connection (§4) and takes every long window from older clients. The help and the hint state the limit |
| Q2 | Should a forwarded request also be kept out of the 10-minute window, or *Allow for 10 minutes* be withheld on a forwarded prompt? | **No.** The issue keeps both as today |
| Q3 | Answer SUCCESS to a bind? | **No, FAILURE as today.** The agent verifies nothing, and the wire stays byte for byte what the live sections already pass with |
| Q4 | A window that covers forwarded logins for one approved destination host, proven by the chain of bindings? | **Not in this plan; a new issue if wanted.** It needs verification of host-key signatures in an extension with no runtime dependency, it holds only with OpenSSH 8.9 or newer, and windows are per key since #197 |
| Q5 | Name the forwarding host (its host key) in the prompt? | **No.** It would be an unverified claim on the lines people are told to trust |
| Q6 | A notice when a login arrives with no mark? | **No; documentation only.** It would show on every login from an older client |

## 10. Boundaries

| Item | This plan | [PLAN_ssh_certificate_logins.md](PLAN_ssh_certificate_logins.md) (#279) |
|---|---|---|
| Which requests ARE logins (`describeSignRequest`) | untouched | changes it |
| Which logins a long window may cover (`longWindowClaim`'s inputs) | adds the origin | untouched |
| `sshAgentProtocol.ts` | adds the bind reader and one constant | changes the userauth reader; disjoint functions |
| The SSH agent itest | a section file of its own | a section file of its own |

Either may go first; the second rebases. With both built, a certificate login through a forwarded agent is
`forwarded-login`. (#279 went first; this branch merged it on 2026-12-06 — deviation 15.)

[PLAN_ssh_exec_own_agent_forwarding.md](../todo/PLAN_ssh_exec_own_agent_forwarding.md) decides WHICH agent `ssh:exec` forwards
(argv and environment). It touches no file of this plan; disjoint.

## 11. Growth budget

One flag per open connection, gone with the connection. One log line per marked connection, in the output channel VS
Code owns. The itest's `sshd -d` runs serve one connection each and end with their leg; their folder is owned by the
section's scope and removed by it. Nothing is stored.

## 12. Definition of Done

- [x] Step 0 measured and recorded here, before any parser code; each assumption of §3 is then verified or stated as open. *(Linux only — see As built.)*
- [x] Every RED of §8 observed on unfixed code and quoted beside its GREEN. *(In the commit message of e54a7585 and in `research/module_tests.md`; there is no pull request yet.)*
- [x] `npm run typecheck`, `npm test`, `npm run lint` and `npm run ratchet` green in `src_vs_code`; no file over 800 lines.
- [ ] The live section (13 since the merge with main) RUNS in CI (not skipped). *(Open: nothing is pushed. It ran locally, and `research/module_tests.md` names its flows.)*
- [x] Help changed in all five languages; README, CHANGELOG and `research/module_extension.md` say what the code does, the 8.9 limit included.
- [x] Fable's security judgement on the mark and the claim; coai `review_plan` → `proceed` before code and `review_code` after; every finding resolved. *(The plan round passed, one reviewer; the code round passed on 483ff1d0, two findings, both fixed; the security review found two Low items, both fixed — As built, The gates.)*
- [ ] The owner's hand checks of §8 on Windows and through the WSL relay. *(Open.)*
- [x] `public-hygiene.mjs` and `plan-lifecycle.mjs` clean; this plan is promoted with its deviations, and the row of the parent plan's open tail says so. *(Promoted when built, before a release, at the coordinator's instruction.)*

## Epics

**E1 — the mark, the claim and their proof** (the whole plan; one stories document,
`todo/PLAN_ssh_forwarded_agent_window_E1.md`, written when the epic starts).

- **Goal:** §5 built, §6 written, §8 green.
- **Scope:** the files of the status line.
- **Depends on:** nothing. Q1-Q6 stand at their defaults unless the owner changes one before step 1.
- **Cornerstones:** the fail-closed read of the mark and its per-connection life (`sshAgentProtocol.ts`,
  `sshAgentServer.ts`), and the claim (`agentConsent.ts`). Both are authorisation inputs.
- **Done when:** §12 holds.

## As built, and deviations (2026-12-06, commit e54a7585)

**Step 0, measured before any parser code** (OpenSSH 10.2p1 in WSL; a logging proxy on the compiled `FrameReader`, in
front of a real `ssh-agent`; `ssh -A` to a user-mode `sshd -d` whose remote command used the forwarded agent):

| Connection | Frames, in order |
|---|---|
| 1, the client's own login | the bind with the flag 0, identities, sign |
| 3, opened for the forwarded channel | **the bind with the flag 1, first**; then the REMOTE `ssh`'s own bind with the flag 0, identities, sign |

That bind (208 bytes) is the fixture `CAPTURED_FORWARDING_BIND` of `src/test/sshSessionBind.ts`. This verifies §3's
reading of `client_request_agent` on Linux. **Not measured, still assumed:** the Windows `ssh.exe` over the named pipe,
and `ssh` in WSL through the relay (the relay's code was read: it copies bytes, one connection each). Until the
owner's hand check, the exclusion on Windows is unproven; where no bind arrives the request is `unmarked` and a long
window covers it, exactly as before this change.

**The open questions stand at their defaults**, each in one named place, so a later answer is one edit:

| # | Default built | The one place |
|---|---|---|
| Q1 | an unmarked request is still covered | `ORIGINS_A_LONG_WINDOW_COVERS` in `agentConsent.ts` (a closed set of what IS covered) |
| Q2 | the 10-minute window covers a forwarded request | no code: the `all` scope reads no claim (`coveringAt`); pinned by F4 and F6b |
| Q3 | the bind is answered FAILURE | the comment in `SshAgentServer.handle` |
| Q4 | no window pinned to one destination host | the claim `forwarded-login` (doc comment of `LONG_WINDOW_CLAIMS`) |
| Q5 | the prompt names no host | `FORWARDED_REQUEST_LINE` in `sshAgentTexts.ts` |
| Q6 | no notice for an unmarked login | no code; the help, the hint, the README and the CHANGELOG state the limit |

**Deviations from §5 to §8.**

1. **Three origins, not two.** §5.4 named `forwarded` and `unmarked`. Built: `forwarded`, `bound`, `unmarked`
   (`SIGN_ORIGINS`). `bound` is a connection whose only mark is a bind with the flag 0. It is NOT proof of a local
   program (§4: anyone who reaches an unmarked connection can send one) and is treated like `unmarked`. It is kept
   apart so that Q1 is a one-word change of one set, and so that a test can show the remote `ssh`'s flag-0 bind does not
   unmark a forwarded connection. The covered origins are a closed list: an origin nobody foresaw is refused.
2. **A bind that cannot be read has its own log line** (*a connection sent a bind that could not be read — no long
   window covers its requests*), so the log does not claim the client marked it. Deviation 13 does the same for the
   prompt.
3. **The log names a forwarded request at arrival**, one line for every such request (`SshAgentVoice.noteArrival`),
   instead of changing the *covered* and *asked* lines as §6 said: one line answers "what did the remote host use this
   key for" whether a 10-minute window covered the request or a prompt asked.
4. **Where the tests live.** The parser's tests are `sshSessionBind.test.ts`, not `sshAgentProtocol.test.ts`; the
   server's are `sshAgentServerOrigin.test.ts`, with the socket harness moved from `sshAgentServer.test.ts` to
   `test/sshAgentServerRig.ts`. Both existing files were near their size limit.
5. **§8's server test "a request whose prompt is open keeps its origin when a bind comes later"** is built as a
   request, a bind and a second request in one chunk (`['unmarked', 'forwarded']`). The origin is captured
   synchronously at dispatch, so an open prompt adds no second path; the manager's side of a waiting request is F6.
6. **Two tests were not seen red:** F6b (a waiting forwarded login is covered by a 10-minute window) and the oversize
   bind. Both hold behaviour that must NOT change and passed when written. The controls of the seam run did too.
7. **The integration test's shared login helpers** went to a new `scripts/itestLoginWorld.cjs`, not `itestSshd.cjs`:
   they need the stubbed `vscode` world and the manager, which `itestSshd.cjs` (process starters only) does not hold.
8. **Leg 5, `ssh -J`, was not run.** With a jump the second login is the local client's own, the path the control's
   login 2 already walks; a leg needs a jump-capable pair of `sshd` the rig does not start. That a jump sends no
   forwarding bind stays as §3 has it: known behaviour, not read in the source and not measured.
9. **The hint's words** are `FORWARD_WINDOWS_HINT_HTML` in `sshAgentTexts.ts`, not in `entityFormPage.ts`, which they
   pushed to 803 lines. The OpenSSH version in every text comes from one constant, `SESSION_BIND_SINCE`.
10. **README:** a new paragraph, *A forwarded agent and the windows*, after *A longer window, for SSH logins only*; the
    two existing paragraphs were left as they were.
11. **No stories document** (`PLAN_ssh_forwarded_agent_window_E1.md`): the one epic was built in one task, straight
    from §7 and §8.
12. **`sshAgentManager.ts` is at 796 of 800 lines**, as §5 planned: one field and edited lines, no new method.

13. **A fourth origin, `unreadable`, and a fifth claim, `unreadable-login`** (after the security review, its Low 1;
    with deviation 1 this makes four origins). §5.2 said a malformed bind turns the forwarded flag on. As first built, it
    did, and the prompt of such a request then said *the ssh on this computer marked it* — which is not known of a cut,
    crafted or newer-format frame. Now a bind that cannot be read makes the connection `unreadable`: not in
    `ORIGINS_A_LONG_WINDOW_COVERS`, so refused a long window exactly as before, with a prompt line
    (`UNREADABLE_MARK_LINE`), a refusal reason and a log line that say only that a session mark could not be read. An
    origin nobody foresaw gets the same claim. A connection only moves up `unmarked` → `bound` → `unreadable` →
    `forwarded`. The help says it in five languages.
14. **One more suite, `sshAgentManagerForwardedWire.test.ts`** (the security review's Low 2): the captured frame through
    the real server into the real manager, on every OS of the unit suite; §8 had the two halves and the POSIX-only
    live section.
15. **Merged with main on 2026-12-06 (#440, #439, #279, #442, #159 E1), and what that renamed.** The live section is
    **section 13** of `ssh-agent-itest.cjs` (#440's keys took 12) and its manager's folder is `w5` (#279's certificate
    leg took `w4`); the help tests are **H7–H10 and H8b** (#440's tests of that file took H3). #279's certificate leg
    runs on `itestLoginWorld.cjs` — its `authorizedLine` went into `withKeyFiles`, and its scenario is handed the new rig
    value as every scenario is. In the help of the five languages #279's certificate sentence stands before the
    forwarded sentences, so the exclusion is read last and of every login. **A certificate login through a forwarded
    agent is `forwarded-login`** (§10 said so): `longWindowClaim` reads the purpose's kind and nothing of
    `certificate`. Two tests hold it — `agentConsent.test.ts`, on what the real classifier says of three real
    `ssh-keygen` certificates, and `sshAgentManagerForwardedWire.test.ts` **W3**, through the real server and manager,
    each with its positive beside it (with no mark the certificate login is covered). Both passed when written; with
    `'forwarded'` added to the covered set they fail on their behaviour (`login` where `forwarded-login`; `1 !== 2`
    dialogs). The live section has no certificate leg of its own: a forwarded certificate login needs the certificate
    file on the forwarding host, which the rig does not place there.

**The gates.** The coai code round on 483ff1d0 passed; its two findings are in 655e910b (the offer's contract in
`research/module_extension.md` lists `forwarded-login`; `itestLoginWorld.cjs` hands the scenario a new rig value and
writes nothing onto the caller's). The security review found no High or Medium defect — a forwarded request reaches
a long window by no path it traced — and two Low items, deviations 13 and 14.

**Observed.** Seam RED: the touched suites, 198 tests, 159 pass, 39 fail, each on its behaviour. GREEN: 212 of 212.
`npm test` once, under a 4 GB memory cap: 9287 tests, 9242 pass, 0 fail, 45 skipped. Typecheck, lint, ratchet,
public-hygiene and plan-lifecycle clean. The live section (then numbered 12): 19 checks pass; reverted (`'forwarded'` added to the covered set),
six fail — *the login to B raised exactly ONE dialog* `0 dialogs`, and the log shows the login window covering the
forwarded login. The words of each RED are in `research/module_tests.md`.

**One check outside this change failed once; its cause was found by reading, not by a re-run.** In the reverted
integration run (15:36 to 15:43), M7 `m7-a-m2-mismatch` (M2.5) found `creds-<user>-f34b41d6016d.sock` in `/tmp`.

- *What the check reads* (`scripts/itestRowOtherKey.cjs`, `standInGuard`; `scripts/itestProbeInstall.cjs`,
  `HOST_TMP = '/tmp'`, `tmpNames`): the names in the MACHINE's `/tmp` that begin with `creds-`, were not there when the
  leg began, and are not the leg's own bridge socket. The product puts the remote end of every Remote Bridge at
  `/tmp/creds-<user>-<random id>.sock` (`src/sshBridge.ts`, `remoteSocketPath`), and the harness's "remote host" is this
  machine.
- *It was not this leg.* Its own checks in the same run say so: all four connection starts ended with 255 (M2.1), its
  `sshd` logged 0 accepted logins (M2.3), and its own socket was never made (M2.4). The run recorded 42 socket names;
  this one is in none of its records.
- *Whose it was.* Another session ran the same harness from another worktree at the same time (its log ended at
  15:41). That log names the socket as its own: `M5 m5-g: bridge socket creds-<user>-f34b41d6016d.sock`. The mirror
  image is there too: four of ITS checks (M2.5, M3.8, M7 M2.5, M7 M1.18) failed on socket names that this run's log
  names as its own bridges (legs `m6-named-bridge`, `m6-stored-replaced`, `m4-a-none`).

**Can it happen on this branch?** Yes, and on `main` as much: whenever two runs of this harness (or a real Remote
Bridge to this machine) overlap on one machine, the guards M1.18, M2.5 and M3.8 of each can fail on the other's
sockets. It is a property of a guard that reads a shared `/tmp`, not of this change: nothing here touches the bridge,
and the reverted line (one origin more in a set) cannot make a file. Where one run has the machine — a CI runner, or
the run on 483ff1d0, which had no other beside it — every check passed (1768 `ok`, 0 `FAIL`). The fix, if one is
wanted, belongs to the harness (one run at a time under a lock, or a guard that knows the sockets of its own run
only); it is not in this plan.

**Still open.** The owner's hand checks on Windows (`ssh.exe` over the named pipe; WSL through the relay); the live section's
first run in CI; the answers to Q1 and Q4, which the coordinator takes to the owner; the Mermaid diagram of §5 was not
rendered, and shows two of the four origins. (The coai code round and the security review were run by the
coordinator after e54a7585: *The gates* above.)
