# PLAN — an SSH login with an OpenSSH certificate is named as a login, and a login window can cover it

> Status: **IMPLEMENTED, 2026-12-06** on `feat/ssh-certificate-logins`, not released; deviations in
> [§ Deviations](#deviations).
> Scope: `src_vs_code/src/sshAgentProtocol.ts` (the userauth classifier), its tests, one live leg of the SSH agent
> itest, `research/module_extension.md` and `research/module_tests.md`. Extension only; no format, contract or server
> change.
>
> Issue: [#279](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/279). Extracted from the open tail of
> [PLAN_ssh_allow_longer_windows.md](PLAN_ssh_allow_longer_windows.md) §18 (#197, implemented 2026-10-22).
> The coai plan gate passed on 2026-12-05 with two findings, both accepted and folded into §6 and §8.

**Boundary with [PLAN_ssh_forwarded_agent_window.md](PLAN_ssh_forwarded_agent_window.md)** (#271, built 2026-12-06,
merged with this plan's code on its branch): that plan added a reader for OpenSSH's `session-bind` message to
`sshAgentProtocol.ts` and hands the request's origin to `longWindowClaim`; it does not change `describeSignRequest`.
This plan changed which requests ARE logins and left the claim's inputs alone. Disjoint functions. With both built, a
certificate login through a forwarded agent is a login whose origin is `forwarded`: the claim is `forwarded-login`, and
no long window covers it, while the 10-minute window still does. `agentConsent.test.ts` holds that on what the real
classifier says of the three `ssh-keygen` certificates of `sshCertificateFixtures.ts`, and
`sshAgentManagerForwardedWire.test.ts` **W3** through the real server and the real manager.

## 1. The symptom

A person logs in to a server with an OpenSSH **user certificate**, and the private key is in this extension's SSH
agent. The client puts the certificate blob, not the plain public key, into the userauth request it asks the agent to
sign. The classifier compares that blob byte for byte with the signing key, finds a difference, and calls the request
`unknown`. So, today:

- the prompt says *"a signature whose purpose this build does not recognise"*, not *an SSH login as "user"* with the
  server's host key;
- `longWindowClaim` makes it `not-login`, so the prompt offers no *Allow longer…*, and an open login window
  **never covers it** — every certificate login asks again, or needs the 10-minute window, which covers every purpose.

This is the safe direction, chosen on purpose in #197 E1.1 and pinned by a test. It is still a defect for every person
whose servers use certificates: they get the vague prompt that #197's own screenshot complained about.

## 2. What the code does today (verified 2026-12-05 on `origin/main` 45a9f882)

First written against 957e4d44 (2026-10-23). `git diff 957e4d44 45a9f882` is empty for `sshAgentProtocol.ts`,
`agentConsent.ts`, `sshAgentSign.ts`, `sshAgentServer.ts`, `test/sshAgentProtocol.test.ts` and `test/sshUserauth.ts`, so
their references below are unchanged; the itest references moved and are updated.

| Fact | Where |
|---|---|
| The classifier's entry point; anything that is not SSHSIG goes to the userauth reader | `src_vs_code/src/sshAgentProtocol.ts:418-422` (`describeSignRequest`) |
| Its written contract says a certificate login is reported as unrecognised, because the agent holds plain keys | `sshAgentProtocol.ts:372-375` |
| A userauth is a login only when its key blob **equals** the signing key's blob and its algorithm fits that key | `namesThisKey` `sshAgentProtocol.ts:296-301`; `algorithmFits` `:291-293`; `algorithmMatches` `:286-288` (the key's own type, or `rsa-sha2-256/512` for `ssh-rsa`) |
| The tail (nothing, or the host key) is read only after `namesThisKey` passes; a failure is `unknown` | `readKeyTail` `:343-346`; `describeUserauth` `:352-359` |
| Why a certificate BODY handed over as data is never read as a login: a 32-byte cert type reads as a session id, and the next byte is the top byte of the nonce's length, bounded by `MAX_FRAME_BYTES` | `:390-395`; `MAX_FRAME_BYTES` `:43` |
| `unknown` becomes `not-login` — no long window, no *Allow longer…* | `src_vs_code/src/agentConsent.ts:198-203` (`longWindowClaim`) |
| The server classifies against the request's own key blob | `src_vs_code/src/sshAgentServer.ts:236` |
| The server finds the key by **exact** blob equality; no match is `FAILURE` with no prompt. So a `SIGN_REQUEST` that names a certificate blob is refused before the classifier runs | `keyFor` `sshAgentServer.ts:254-256`, used at `:228-231` |
| The SHA-1 rule reads the type of the LOADED key (the manager's own map), not the request's blob or algorithm | `arrivalOf` `src_vs_code/src/sshAgentManager.ts:476-483`; `signsWithSha1` `sshAgentSign.ts:57-60` |
| The key types the agent can hold: Ed25519, RSA, ECDSA P-256/384/521 (no DSA, no `sk-` keys) | `SshKeyAlgorithm` `src_vs_code/src/sshKeyParse.ts:37` |
| The manager's stubbed-server rig hands the gate a ready-made purpose, so it never runs the classifier; only the real-server rig does (an RSA key, flags 0-6, built with `userauth` and sent on the socket) | `ask` `src_vs_code/src/test/sshAgentLongerRig.ts:96-99`; L10 in `src_vs_code/src/test/sshAgentManagerFlags.test.ts:29` (`world({ realServer: true })`) |
| **The test that pins "certificates are unknown"**: *a userauth that names an OpenSSH certificate is unrecognised when the agent signs with the plain key* (with a positive control for the plain key) | `src_vs_code/src/test/sshAgentProtocol.test.ts:382-392` |
| The certificate-BODY test, which must stay as it is | `src_vs_code/src/test/sshAgentProtocol.test.ts:394-402` |
| The shared userauth builder the fixtures use | `src_vs_code/src/test/sshUserauth.ts:64` (`userauth`) |
| The live sshd helpers: `startSshd` takes `extraConfig` (more `sshd_config` lines, e.g. `TrustedUserCAKeys`); `login` takes `options` (more `ssh` arguments, e.g. `-o CertificateFile=…`). The sshd is the run's (`CREDS_ITEST_SSHD`, G1 E3.S2), the system's by default | `src_vs_code/scripts/itestSshd.cjs:102` (`startSshd`), `:177` (`login`); `scripts/lib/sshdRun.cjs:86` (`oneConnectionConfig`) |
| Section 7, the live login window: each leg writes the PLAIN key into its own `authorized_keys`. The itest is **787** lines of the 800 limit (792 on the open #260 branch) | `scripts/ssh-agent-itest.cjs` `liveLoginWindow` `:629`; `windowLeg` `:676`, its `authorized_keys` `:685-687` |
| The docs that say a certificate login is unrecognised | `research/module_extension.md:6342` (the classifier row); `research/module_tests.md:1969` (the `sshAgentProtocol.test.ts` row) |

**What changed on `main` since 2026-10-23, and what it means here.** #257 (caeaeb44: a deleted, trashed or replaced
key leaves the agent; key generations), #280 (3f4a8e02: a closable consent turn) and #284 (bc676f85: the prompt names
its VS Code window) changed `sshAgentManager.ts`, `sshAgentTexts.ts`, `consentTurns.ts` and the reconciler. None of them
touched the classifier, the claim or the SHA-1 rule, and none changes a decision of this plan. The login sentence the
prompt shows still comes from `describePurpose`. **#260 is not on `main`:** its PR #438 (`feat/ssh-prompt-budget`) is
open. It changes `ssh-agent-itest.cjs`, `sshAgentManager.ts`, `sshAgentTexts.ts`, `research/module_extension.md`,
`research/module_tests.md` and `CHANGELOG.md`, but not the classifier. Boundary: the prompt budget counts the prompts
that are shown. A certificate login that a window covers shows no prompt, so it is not counted, just like a covered
plain login. Both branches touch the two module docs and `CHANGELOG.md`, and the itest too if the new leg is called
from it. Whichever branch merges second rebases those files.

## 3. Measured 2026-12-06, before the parser code

**Result** (`OpenSSH_10.2p1 Ubuntu-2ubuntu3.8` client and sshd, a throwaway Ed25519 CA, `TrustedUserCAKeys`, an empty
`authorized_keys`, the certificate given by `CertificateFile`, the key in an agent, every `SIGN_REQUEST` recorded on the
socket):

| Key | `SIGN_REQUEST` key blob | userauth method | userauth algorithm | userauth key blob | flags | sshd |
|---|---|---|---|---|---|---|
| Ed25519 | the PLAIN `ssh-ed25519` key | host-bound | the `ssh-ed25519` certificate name | the certificate | 0 | `Accepted publickey … ED25519-CERT` |
| RSA 3072 | the PLAIN `ssh-rsa` key | host-bound | the `rsa-sha2-512` certificate name | the `ssh-rsa` certificate | 4 | `… RSA-CERT` |
| ECDSA P-256 | the PLAIN `ecdsa-sha2-nistp256` key | host-bound | the `ecdsa-sha2-nistp256` certificate name | the certificate | 0 | `… ECDSA-CERT` |
| RSA, client forced to the `ssh-rsa` certificate name (SHA-1) | no `SIGN_REQUEST` reached the agent; `ssh` exit 255 | | | | | |

So the plan holds: the request names the plain key (`keyFor` finds it), and only the classifier was in the way. The SHA-1 RSA
certificate login could not be produced with this client; the classifier still accepts its name, and the flags make it
`sha1-login`, which a unit test and a manager test hold.

What was to be measured, as planned:

- **What OpenSSH really sends** when the certificate is a file (`CertificateFile`) and the key is in this agent: the
  `SIGN_REQUEST`'s key blob (plain key or certificate?), the userauth's blob and its algorithm name. The existing
  fixture assumes *plain key in the request, certificate in the userauth, algorithm = the cert type*
  (`sshAgentProtocol.test.ts:383-387`). That fixture is hand-built, not measured. Reading OpenSSH's client source
  (`sshconnect2.c`, `sign_and_send_pubkey`: a certificate identity signs through the identity whose plain public key
  equals the certificate's) predicts the same shape, but a reading is not a measurement. **If the request names the
  certificate**, `keyFor` refuses it before the classifier runs (§2), the parser change alone does nothing, and this
  plan stops for a re-plan.
- **The RSA algorithm names** a client sends with an RSA certificate (OpenSSH `PROTOCOL.certkeys`: the
  `-cert-v01` names, with the `openssh.com` domain suffix, of `rsa-sha2-256`, `rsa-sha2-512` and `ssh-rsa`) — confirm
  them in the live login, not from the document alone. (The full names are not written here: the public-hygiene
  check reads `name@domain` as an e-mail address; the code builds them by `join`, as `sshAgentProtocol.test.ts:385`
  does.)
- A certificate **added to the agent** itself is out of scope: this agent serves plain keys only.

## 4. Design sketch (the plan gate decides)

- A userauth's key blob is a login for the signing key when it is **either** that key's blob (today) **or** an OpenSSH
  certificate of a type in a closed set whose **embedded public-key fields equal the signing key's fields**, parsed to
  its exact end (nothing after the last field). Only the key fields are compared. The agent does not check the CA's
  signature, the principals or the validity dates — the server does — and nothing else in the certificate may make a
  request a login.
- The closed set is the certificate types of the five key types the agent can hold (`sshKeyParse.ts:37`): the
  `-cert-v01` forms of `ssh-ed25519`, `ssh-rsa` and the three `ecdsa-sha2-nistp*`. DSA and `sk-` certificates are not
  in it, because the agent cannot hold those keys. Each certificate type names exactly one plain key type, and that
  type must be the signing key's.
- "Equal" means byte-equal. Per OpenSSH `PROTOCOL.certkeys`, the key fields sit between the nonce and the serial, in
  the same order as in the plain blob (Ed25519 `pk`; RSA `e`, `n`; ECDSA curve, point). So `string(plain type) ||
  those bytes` is rebuilt and compared with the signing key's blob by `Buffer.equals`. The comparison is not
  semantic: no mpint normalisation and no key object.
- The algorithm must fit: the certificate algorithm of the signing key's type, from a closed set compared with
  `Set.has` (CodeQL: no lookup keyed by the requester's text).
- `signsWithSha1` does not change: it reads the signing key's type (`sshAgentManager.ts:481`) and the request's
  flags, so an RSA certificate login that would be signed with SHA-1 stays `sha1-login` — never a long window.
- What the prompt shows stays the login text it shows for a plain key. Whether it also names the certificate (key id,
  principals — the requester's text) is a question for the plan gate, not assumed.
- The certificate-body rule (`:390-395`) and its test stay unchanged.
- The classifier is an authorisation boundary: Fable's security judgement at review.

## 5. Build order

1. **Measure** (§3) with a live `sshd` that trusts a throwaway CA (`TrustedUserCAKeys`) and a user certificate signed
   by it, for an Ed25519 and an RSA key. Its principal is the login user. Record the bytes' shape, `ssh -V` and the
   sshd version in this plan. The leg's `authorized_keys` holds **no** plain-key line, unlike section 7's: otherwise
   a refused certificate falls back to the plain key and the leg is green for the wrong reason. The leg also
   reads sshd's `-d` output for an accepted *certificate*. The itest is at 787 lines (792 with #438): the certificate
   leg goes into its own script or section file, reusing `itestSshd.cjs`'s `startSshd` (`extraConfig`) and `login`
   (`options`), not into the itest body.
2. **RED.** Rewrite the guarantee at `sshAgentProtocol.test.ts:382-392` — a certificate login for THIS key is a login —
   and watch it fail on `main`.
3. **Parser** in `sshAgentProtocol.ts` (complexity ≤ 4 per function; closed sets). That file is 523 lines; if the
   parser takes it past 800, it goes into its own pure module that `namesThisKey` calls. One certificate builder
   for the tests, beside `test/sshUserauth.ts`, built from the real plain blob.
4. **Manager test, through the REAL server** (`world({ realServer: true })`, the socket, `userauth` with the
   certificate blob — the shape of L10 in `sshAgentManagerFlags.test.ts`). A stubbed-server test hands the gate a
   ready-made purpose (§2) and would pass without the classifier. Cases: a login window covers a certificate login of
   the same key; an RSA certificate login with flags 0 is not covered.
5. **Live leg** in CI (POSIX), a missing `sshd` fails under `CI=true` as the other live sections do.
6. **Docs:** `research/module_extension.md:6342` (the classifier row, which says a certificate login is
   unrecognised), `research/module_tests.md:1969` and the new leg's row, the contract on `describeSignRequest`
   (`sshAgentProtocol.ts:372-375`), `CHANGELOG.md`.

## 6. Test plan

- Unit, each with a break-it: a certificate for this key is a login (Ed25519, ECDSA, RSA with SHA-2); a certificate
  for ANOTHER key is `unknown`; a certificate with bytes after its last field is `unknown`; a truncated certificate is
  `unknown`; a certificate type that does not match the algorithm is `unknown`; an unknown certificate type is
  `unknown`; a certificate of another key type (an ECDSA certificate asked of an Ed25519 key) is `unknown`;
  `has_signature = FALSE` with a certificate is `unknown`; the certificate BODY test (`:394-402`) stays green
  unchanged.
- RSA, one positive unit case per certificate algorithm the design accepts over an `ssh-rsa-cert-v01` blob: the
  `-cert-v01` forms of `rsa-sha2-256`, `rsa-sha2-512` and `ssh-rsa` (the last is a login to the classifier; the flags
  make it `sha1-login`). Each uses the request shape measured in §5 step 1. Negatives: algorithms that do not fit
  the key are `unknown` — the plain `rsa-sha2-256` / `rsa-sha2-512` / `ssh-rsa` names over a certificate blob, the
  certificate name of another key type, a `rsa-sha2-384` certificate name, and a wrong-case name.
- Manager, through the real server (§5 step 4): covered by a login window; the RSA SHA-1 leg is not covered.
- Live: one certificate login with *Allow longer…* → 1 hour, then a second login with no dialog.

## 7. Growth budget

None. A pure parser change; nothing is stored, cached or spawned beyond the itest's existing one-connection `sshd -d`
runs, which end with their test.

## 8. Definition of Done

- [x] §3 measured and recorded here, before any parser code.
- [x] Every RED observed on unfixed code (recorded below, for the PR).
- [x] `npm test`, `npm run typecheck`, `npm run lint`, `npm run ratchet` green in `src_vs_code`; files ≤ 800 lines.
- [ ] The live certificate leg RUNS in CI (not skipped) — it ran locally; CI runs it with section 7 on the PR.
- [ ] Fable's security judgement on the classifier change; coai `review_code` after; every finding resolved — owed on
      the branch before the PR (`review_plan` reached `proceed` on 2026-12-05).
- [x] Docs per §5 step 6; `plan-lifecycle.mjs` clean.
- [x] When the implementation is finished (not at release), this plan is promoted to `research/` with status
      IMPLEMENTED and a Deviations section, in the same branch.

## Changes

- 2026-12-06: a committed fixture of real `ssh-keygen` certificates (`test/sshCertificateFixtures.ts`, public halves only,
  Ed25519, ECDSA P-256 and RSA; the owner allowed public throwaway keys and certificates on 2026-12-06), so the parser is
  proven on what `ssh-keygen` writes and not only on the test builder's layout.
- 2026-12-06 (coai code gate on f153d08d, finding 1, security): only a USER certificate (`type` field 1) names a login;
  the serial and the type are read separately, and a host certificate (2) or any other type is `unknown`.
- 2026-12-06 (same gate, finding 4): the purpose carries `certificate: true`, and the prompt and the log say *an SSH login
  as "…" (ssh-connection) with an OpenSSH certificate* — this build's words; the key id and principals stay unshown.
- re-reviewed 2026-12-06 — the whole plan re-read after the second change: both narrow or name what §4 left open (§4's
  "nothing else in the certificate may make a request a login" now excludes host certificates explicitly; §4's prompt
  question is answered without showing the requester's text). No other section changes; the plan did not get smaller.

## Deviations

- **REDs, on unfixed code (2026-12-06), then GREEN.** Six tests failed: the rewritten guarantee in
  `sshAgentProtocol.test.ts` and three in `sshCertificateLogin.test.ts` with `actual: { kind: 'unknown' }` where
  `expected: { kind: 'ssh-login', user: 'git', service: 'ssh-connection' }` (the host-bound one with its host key); the two
  manager tests through the real server with `actual: [ 'Allow once', 'Allow for 10 minutes', 'Deny' ]` where
  `expected: [ 'Allow once', 'Allow for 10 minutes', 'Allow longer…', 'Deny' ]`. After the parser: 57 of 57 in the three
  files. Break-its on a compiled copy: no exact-end parse (3 tests red), key fields not compared (2), algorithm not
  checked (1), certificate type not checked (1). The live leg, run against a compiled copy with the certificate branch
  cut out (the old behaviour): login 1 offered three buttons (`["Allow once","Allow for 10 minutes","Deny"]`), the
  agent logged *unrecognised signing request*, login 2 asked again and failed (*agent refused operation*); six of its
  checks FAIL. With the parser, all thirteen pass. The gate's two code findings, red on f153d08d: a host certificate
  (type 2) classified `{ kind: 'ssh-login', user: 'git', service: 'ssh-connection' }`; every certificate login lacked
  `certificate: true`, and the real-server prompt said *… (ssh-connection)?* with no certificate words (7 of 59 red).
  After the fix, 59 of 59; with the security review's tests, 61 of 61.
- **Where the code went.** The parser stays in `sshAgentProtocol.ts` (now 643 lines, under 800), as §5 step 3 allows:
  a module of its own would import `ByteReader` from the file that calls it. The number of key fields per type is a
  closed `Map` keyed by the SIGNING key's type (the agent's own key, found by exact blob equality in `keyFor`), never by
  the requester's text; the certificate algorithm reuses `algorithmMatches` after the suffix.
- **Where the tests went.** The new unit cases are a file of their own, `sshCertificateLogin.test.ts` (15 tests);
  `sshAgentProtocol.test.ts` keeps the rewritten guarantee and the certificate-body test unchanged. The builder is
  `test/sshCertificate.ts`; its layout is checked against the real certificates.
- **The live leg** is a third leg of section 7, `scripts/itestCertificateLogin.cjs`, through section 7's own
  `windowLeg`, `firstLoginPicksOneHour` and `secondLoginRidesTheWindow`: `windowLeg` takes `rig.authorizedLine` (the
  certificate leg writes an EMPTY `authorized_keys`), and `itestSshd.cjs`'s `login` takes `rig.loginOptions` (the
  `CertificateFile`) and calls `rig.onSshdLog` with each run's whole `sshd -d` output; the scenario logs in on a NEW rig
  and collects the outputs in its own list (the gate's finding 3: the rig it was given is not changed), so the leg checks
  that both runs say `Accepted publickey … ED25519-CERT` and that the prompt says *with an OpenSSH certificate*. Ed25519 only, as §6 asks; section 7 now runs eight `sshd -d` runs, not six
  (2188 ms locally). `ssh-agent-itest.cjs` is 794 lines.
- **#260 merged meanwhile** (§2 said it was open): its section 11 is on `main`, and this branch merged `main`; no
  conflict with the classifier.
- **Growth (§7):** two more one-connection `sshd -d` runs and a throwaway user CA, inside the section's owned folder,
  removed with the section.
- **The prompt** names a certificate login as a plain-key login plus *with an OpenSSH certificate* (Changes, line 3);
  the certificate's key id and principals are not shown.
- **Owner question, default unchanged (the security review of f153d08d).** A login window is per key, not per form: a
  window opened on a PLAIN-key login also covers certificate logins of the same key (and the reverse), and a certificate
  login reaches every host that trusts its CA, not only the hosts whose `authorized_keys` hold the key. The prompt now
  names the certificate, so the person sees which form opened the window; whether a window should cover only the form
  it was opened on is the owner's to decide. Until then the window covers both forms, as built.
- **Tests the security review asked for** (red under a mutation each, on a compiled copy): a PLAIN key blob under a
  certificate algorithm name is `unknown` (a plain-key branch that accepted either family: 1 red); a P-384 and a P-521
  certificate are logins of their key and not of another key or curve (each map entry removed: 1 red); the type test uses
  types 2 and 0 (type not checked: 1 red). The 4 GB test is renamed to what it proves (no throw, `unknown`); it does not
  observe allocation.
